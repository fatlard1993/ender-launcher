import { copyFile, link, mkdir, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';

import { refuseLinks } from '../gameFolder';
import { checksumOf, ensureFile, isIntact } from '../download';
import { readJson, writeJson } from '../json';
import { entryKey } from '../mods';
import { lockPath, manifestPath, undoDir } from '../paths';
import { lockChanges, readHistory, recordSync } from './history';

/** The newest changes of an instance that can be undone; the jars only older ones had are let go. */
export const UNDO_KEPT = 10;

/** The fields of an instance an undo puts back: what decides its mods. Its memory, account and folders stay. */
export const RESTORED = ['minecraft', 'loader', 'mods', 'chosen', 'pack'];

/** The sources that find a build by the version a lock names, so a mod put back can be pinned at it. */
const PINNABLE = new Set(['modrinth', 'curseforge', 'github', 'codeberg', 'gitlab', 'index']);

/** A build made from source is named by its commit, which no release is tagged as. */
const COMMIT = /^[\da-f]{40}$/;

const jarsDir = name => join(undoDir(name), 'jars');

const syncedPath = name => join(undoDir(name), 'synced.json');

const STAMPED = /^\d{4}-.*\.json$/;

const snapshotPath = (name, at) => join(undoDir(name), `${at.replaceAll(':', '-')}.json`);

const restoredFields = manifest =>
	Object.fromEntries(RESTORED.filter(field => manifest[field] !== undefined).map(field => [field, manifest[field]]));

/** The name a locked jar is kept under: its checksum, or what names its build where its source stated none. */
export const keptName = mod =>
	mod.checksum
		? mod.checksum.replace(':', '-')
		: new Bun.CryptoHasher('sha1').update(`${mod.key}\n${mod.version}\n${mod.filename}`).digest('hex');

/** Keeps each of these locked jars beside the instance, linked where it can be so the bytes are not repeated. */
export const keepJars = async (name, mods, modsDir) => {
	await mkdir(jarsDir(name), { recursive: true });

	for (const mod of mods) {
		const kept = join(jarsDir(name), keptName(mod));

		if (await Bun.file(kept).exists()) continue;

		try {
			await link(join(modsDir, mod.filename), kept);
		} catch (error) {
			if (error.code === 'EXDEV') await copyFile(join(modsDir, mod.filename), kept);
			else if (error.code !== 'ENOENT' && error.code !== 'EEXIST') throw error;
		}
	}
};

const entryFromKey = key => {
	const at = key.indexOf(':');
	const source = key.slice(0, at);
	const rest = key.slice(at + 1);

	if (source === 'url') return { source, url: rest };
	if (source === 'local' || source === 'gradle') return { source, path: rest };

	return { source, id: rest };
};

const declaredIn = lock => new Set((lock?.mods ?? []).filter(mod => mod.requested !== false).map(mod => mod.key));

/**
 * The manifest before a change ender saw only the result of: this one, less the mods the change brought in and with
 * those it took away, by their keys. Used for an instance's first change after ender began keeping what undo takes.
 */
export const approximateBefore = (manifest, lockBefore, lockAfter) => {
	const was = declaredIn(lockBefore);
	const now = declaredIn(lockAfter);
	const keys = new Set(manifest.mods.map(entryKey));

	return {
		...restoredFields(manifest),
		mods: [
			...manifest.mods.filter(entry => was.has(entryKey(entry)) || !now.has(entryKey(entry))),
			...[...was].filter(key => !keys.has(key)).map(entryFromKey),
		],
	};
};

/** Lets go of the oldest states past UNDO_KEPT, and of every kept jar neither a state left nor `lock` names. */
const prune = async (name, lock) => {
	const directory = undoDir(name);
	const states = (await readdir(directory).catch(() => [])).filter(file => STAMPED.test(file)).sort();
	const referenced = new Set((lock?.mods ?? []).map(keptName));

	for (const old of states.slice(0, Math.max(0, states.length - UNDO_KEPT))) await rm(join(directory, old));

	for (const file of states.slice(-UNDO_KEPT)) {
		for (const mod of (await readJson(join(directory, file), {}).catch(() => ({}))).lock?.mods ?? []) {
			referenced.add(keptName(mod));
		}
	}

	for (const jar of await readdir(jarsDir(name)).catch(() => [])) {
		if (!referenced.has(jar)) await rm(join(jarsDir(name), jar), { force: true });
	}
};

/** The manifest as the instance's last sync left it, read as the state before its next change. */
export const keepManifest = async (manifest, { unlessKept = false } = {}) => {
	if (unlessKept && (await Bun.file(syncedPath(manifest.name)).exists())) return;

	await writeJson(syncedPath(manifest.name), { manifest: restoredFields(manifest) });
};

/**
 * Notes a sync of an instance in its history, and keeps what undoing it takes: the manifest and lock before it. The
 * manifest before is `was` when the caller knows it, and otherwise the one the last sync left.
 */
export const noteSync = async ({ name, was, lockBefore, manifest, lock, cause, pack }) => {
	const before =
		was ??
		(await readJson(syncedPath(name), {}).catch(() => ({}))).manifest ??
		approximateBefore(manifest, lockBefore, lock);
	const moved =
		before.minecraft !== undefined && before.minecraft !== manifest.minecraft
			? { from: before.minecraft, to: manifest.minecraft }
			: undefined;
	const entry = await recordSync(name, lockBefore, lock, { cause, pack, moved });

	if (entry) {
		await writeJson(snapshotPath(name, entry.at), {
			at: entry.at,
			manifest: restoredFields(before),
			lock: { mods: lockBefore?.mods ?? [] },
		});
		await prune(name, lock);
	}

	await keepManifest(manifest);

	return entry;
};

/**
 * The manifest an undo writes: `current` with the fields RESTORED as the state before the change had them, and each
 * declared mod with no version pinned at the build put back, so a sync keeps it there until an update.
 */
export const restoredManifest = (current, state, lockMods) => {
	const restored = { ...current };

	for (const field of RESTORED) {
		if (state.manifest[field] === undefined) delete restored[field];
		else restored[field] = structuredClone(state.manifest[field]);
	}

	const versions = new Map(lockMods.filter(mod => mod.requested !== false).map(mod => [mod.key, mod.version]));
	const canPin = entry =>
		entry.version === undefined &&
		PINNABLE.has(entry.source) &&
		versions.has(entryKey(entry)) &&
		!COMMIT.test(versions.get(entryKey(entry)));

	restored.mods = (restored.mods ?? []).map(entry =>
		canPin(entry) ? { ...entry, version: versions.get(entryKey(entry)) } : entry,
	);

	return restored;
};

/** Where a jar of the state being returned to comes from: on disk already, kept, its source path, or its link. */
const originOf = async (mod, { name, modsDir, installed }) => {
	const checksum = checksumOf(mod.checksum);
	const now = installed.get(mod.key);

	if (
		now?.filename === mod.filename &&
		now.version === mod.version &&
		(await isIntact(join(modsDir, mod.filename), checksum))
	) {
		return 'installed';
	}

	if (await isIntact(join(jarsDir(name), keptName(mod)), checksum)) return 'kept';
	if (mod.source === 'local' && (await Bun.file(mod.id).exists())) return 'copied';
	if (mod.url) return 'download';

	return undefined;
};

/**
 * What undoing the newest `steps` changes of an instance would do: the changes undone, the state before the oldest
 * of them, what its mods would change, and where each of its jars would come from or why it cannot.
 */
export const planUndo = async (manifest, lock, steps = 1) => {
	const { name } = manifest;
	const history = await readHistory(name);

	if (history.length === 0) throw new Error(`${name} has nothing to undo: no sync has changed its mods`);
	if (steps > history.length) {
		throw new Error(`${name} has ${history.length} changes in its history, so --to ${steps} reaches past them`);
	}

	const undoing = history.slice(-steps);
	const [oldest] = undoing;
	const state = await readJson(snapshotPath(name, oldest.at), {}).catch(() => ({}));

	if (state.lock === undefined) {
		throw new Error(
			`${name}'s change by "${oldest.cause}" at ${oldest.at} cannot be undone: ender keeps what undoing takes for the newest ${UNDO_KEPT} changes, from those it noted after it began keeping it`,
		);
	}

	const modsDir = join(manifest.gameDir, 'mods');
	const installed = new Map(lock.mods.map(mod => [mod.key, mod]));
	const restoring = [];
	const missing = [];

	for (const mod of state.lock.mods) {
		const from = await originOf(mod, { name, modsDir, installed });

		if (from) restoring.push({ key: mod.key, version: mod.version, from });
		else
			missing.push({
				key: mod.key,
				version: mod.version,
				reason: `${mod.filename} was not kept, and its source gave no link to fetch it again`,
			});
	}

	return {
		instance: name,
		undoing,
		state,
		...(state.manifest.minecraft !== undefined && state.manifest.minecraft !== manifest.minecraft
			? { moved: { from: manifest.minecraft, to: state.manifest.minecraft } }
			: {}),
		changes: lockChanges(lock, state.lock),
		restoring,
		missing,
	};
};

const put = async (mod, from, { name, modsDir }) => {
	const path = join(modsDir, mod.filename);
	const checksum = checksumOf(mod.checksum);

	if (from === 'installed') return;

	await rm(path, { force: true });

	if (from === 'copied') return copyFile(mod.id, path);

	await ensureFile({
		url: mod.url,
		path,
		checksum,
		donors: from === 'kept' ? [join(jarsDir(name), keptName(mod))] : [],
	});
};

/**
 * Puts an instance back as `plan` says: the jars of the state before, its manifest's RESTORED fields, and its lock,
 * noted as a change of its own so undoing it again puts back what this undid. Answers the jars that could not be put
 * back, each with why.
 */
export const applyUndo = async (manifest, lock, plan, { cause = 'ender undo', onFetching = () => {} } = {}) => {
	const { name } = manifest;
	const modsDir = join(manifest.gameDir, 'mods');
	const missing = [...plan.missing];
	const landed = [];
	const target = new Map(plan.state.lock.mods.map(mod => [mod.key, mod]));
	const wanted = new Set(plan.state.lock.mods.map(mod => mod.filename));

	await refuseLinks(manifest.gameDir, modsDir);
	await mkdir(modsDir, { recursive: true });
	await keepJars(name, lock.mods, modsDir);

	for (const mod of lock.mods) if (!wanted.has(mod.filename)) await rm(join(modsDir, mod.filename), { force: true });

	const fetching = plan.restoring.filter(({ from }) => from === 'download');

	if (fetching.length > 0) onFetching(fetching);

	for (const { key, from } of plan.restoring) {
		const mod = target.get(key);

		try {
			await put(mod, from, { name, modsDir });
			landed.push(mod);
		} catch (error) {
			missing.push({
				key,
				version: mod.version,
				reason: `${mod.filename} was not kept, and fetching it again failed: ${error.message}`,
			});
		}
	}

	const restored = restoredManifest(manifest, plan.state, plan.state.lock.mods);
	const written = { ...lock, mods: landed };

	await writeJson(manifestPath(name), restored);
	await writeJson(lockPath(name), written);
	await noteSync({ name, was: restoredFields(manifest), lockBefore: lock, manifest: restored, lock: written, cause });

	return { manifest: restored, missing };
};
