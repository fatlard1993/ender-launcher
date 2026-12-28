import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';

import { readConfig } from '../config';
import { checksumText, ensureFile, pool } from '../download';
import { readJson, writeJson } from '../json';
import { fileIndexIssue, modLink } from '../indexIssues';
import * as instances from '../instance';
import { scanJar } from '../mods/capabilities';
import { readMods } from '../mods/metadata';
import { loaderIdFor, loaderRanges, loaderTheModsNeed } from '../mods/loaderFloor';
import { satisfies } from '../mods/range';
import { LOADER_SERVICES } from '../meta/resolve';
import { checkShape, explanations, forgetLoaded, knownBad, listing, providers } from '../mods/catalog';
import { ownerName, supportOf } from '../mods/support';
import {
	entryKey,
	evidence,
	isWanted,
	reportSync,
	resolveAll,
	resolveEntry,
	sources,
	syncMods,
	unplacedMessage,
	unplacedOf,
} from '../mods';
import { done, fail, info, paint, plural, step, warn } from '../out';
import { paths } from '../paths';
import { lockChanges } from '../instance/history';
import { keepJars, keepManifest, noteSync } from '../instance/undo';
import { UPDATE_WAITING, wouldChange } from '../review';
import { ownOf, withOwn } from '../instance/own';
import { KINDS, reportAssets, syncAssets } from '../mods/assets';
import { ENDER_REPOSITORY } from '../played';
import { hasStarred } from '../stars';
import { changesLine } from '../instance/packChanges';
import { parseModSpec, refineModSpec, specFor, targetInstance } from './context';
import { PackUnread, isRemote, packRevisions, refreshFromPack, sourceOf } from './packSource';

/** The sources that resolve through the index. */
const INDEXED = new Set(['github', 'codeberg', 'gitlab', 'index']);

/** The index's page saying what each finding of a scan means. */
const FINDINGS_PAGE = 'https://fatlard1993.github.io/ender-index/findings';

const contextFor = (manifest, config, flags = {}, { adding = false } = {}) => ({
	minecraft: manifest.minecraft,
	loader: manifest.loader?.type === 'vanilla' ? undefined : manifest.loader?.type,
	key: config.curseforgeKey,
	githubToken: config.githubToken,
	index: config.index,
	allowPrerelease: flags.pre ?? manifest.prerelease ?? config.prerelease ?? false,
	// A source built from disk is rebuilt only when asked, because a gradle build is not something
	// to run behind someone during an ordinary sync.
	buildMissing: flags.build ?? false,
	rebuild: flags.build ?? false,
	trustSecrets: flags.trust ?? false,
	side: manifest.type === 'server' ? 'server' : 'client',
	// Read once a sync asks: the jars the index lists as known bad, refused from any source
	knownBad: () => knownBad({ index: config.index }),
	// A player adding mods places what they require by the newest providers.json, as one just published may need a library
	// as new; an update keeps to the copy it has
	adding,
});

/**
 * A spec naming something already declared: a bare name the index cannot place may still be an
 * older entry's own id, such as a Modrinth slug, so it is matched as written rather than refused.
 */
const leniently = async (spec, config) => {
	try {
		return await refineModSpec(parseModSpec(spec), { index: config.index });
	} catch {
		return parseModSpec(spec);
	}
};

export const syncInstance = async (manifest, config, { withDependencies = true, flags = {}, adding = false } = {}) => {
	const directory = instances.modsDir(manifest);

	await mkdir(directory, { recursive: true });

	const lock = await instances.readLock(manifest.name);

	// Kept before the sync replaces any, as what `ender undo` puts back
	await keepJars(manifest.name, lock.mods, directory).catch(error =>
		warn(`The jars ${manifest.name} has now were not kept for ender undo: ${error.message}`),
	);

	const wanted = isWanted(manifest);
	const result = await syncMods({
		entries: manifest.mods.filter(wanted),
		modsDir: directory,
		lock,
		context: contextFor(manifest, config, flags, { adding }),
		withDependencies,
		modIdCache: join(paths.cache, 'mod-ids.json'),
		scanCache: join(paths.cache, 'scans'),
		clientOnlyCache: join(paths.cache, 'client-only.json'),
	});

	const declaresAssets = KINDS.some(
		kind => (manifest[kind] ?? []).length > 0 || (lock.assets?.[kind] ?? []).length > 0,
	);
	const assets = declaresAssets
		? await syncAssets({
				manifest: {
					...manifest,
					...Object.fromEntries(KINDS.map(kind => [kind, (manifest[kind] ?? []).filter(wanted)])),
				},
				lock,
				context: contextFor(manifest, config, flags),
			})
		: { assets: undefined, installed: [], removed: [], failures: [] };

	const written = { ...lock, ...result.lock, ...(assets.assets ? { assets: assets.assets } : {}) };

	await instances.writeLock(manifest.name, written);
	await noteSync({
		name: manifest.name,
		lockBefore: lock,
		manifest,
		lock: written,
		cause: `ender ${process.argv.slice(2).join(' ')}`.trim(),
		pack: manifest.pack && {
			source: manifest.pack.source,
			...(manifest.pack.version ? { version: manifest.pack.version } : {}),
			...(manifest.pack.revision ? { revision: manifest.pack.revision } : {}),
		},
	}).catch(error => warn(`What this sync changed was not added to ${manifest.name}'s history: ${error.message}`));

	reportSync({ ...result, modsDir: directory });
	reportAssets(assets);
	await followLoaderToMods(manifest, directory);

	return { ...result, failures: [...result.failures, ...assets.failures] };
};

/**
 * A mod that asks for a newer loader than the instance pins would stop the game before anything loads, and only the
 * mods know when that changed: the instance moves to a version they all accept, and says so.
 */
const followLoaderToMods = async (manifest, directory) => {
	const loaderId = loaderIdFor(manifest.loader?.type);
	const pinned = manifest.loader?.version;

	if (!loaderId || !pinned) return;

	const ranges = await loaderRanges(directory, loaderId);

	if (ranges.every(({ range }) => satisfies(pinned, range) !== false)) return;

	const service = LOADER_SERVICES[manifest.loader.type];
	const published = await service.loaderVersions(manifest.minecraft).catch(() => []);
	const version = loaderTheModsNeed(pinned, ranges, published);
	const asking = ranges.filter(({ range }) => satisfies(pinned, range) === false);

	if (!version) {
		warn(
			`${plural(asking.length, 'mod')} need a newer ${service.name} loader than ${pinned}, and none published suits them all: ${asking.map(({ file, range }) => `${file} (${range})`).join(', ')}`,
		);

		return;
	}

	manifest.loader = { ...manifest.loader, version };
	await instances.write(manifest);
	await keepManifest(manifest);

	info(
		`  ${service.name} loader ${paint.dim(pinned)} -> ${paint.green(version)}, which ${asking.map(({ file }) => file).join(', ')} ${asking.length === 1 ? 'needs' : 'need'}`,
	);
};

export const sync = async ({ positionals, flags }) => {
	const { manifest, config } = await targetInstance(flags.instance ?? positionals[0]);

	step(`Syncing mods for ${manifest.name}`);

	const { failures } = await syncInstance(manifest, config, { withDependencies: flags.deps !== false, flags });

	return failures.length > 0 ? 1 : 0;
};

/**
 * The mod ids the jars these resolve to declare, which is what answers a requirement, not what their entries are
 * called: mr:geyser's jar is geyser-fabric. Read from the ids a sync already keeps by checksum, and otherwise from the
 * jar, fetched to a scratch folder and kept by checksum for the sync that follows.
 */
export const providedBy = async (resolutions, cache = join(paths.cache, 'mod-ids.json')) => {
	const known = await readJson(cache, {});
	const keyOf = resolution => checksumText(resolution.file?.checksum);
	const unread = resolutions.filter(
		resolution => (resolution.file?.url || resolution.file?.localPath) && known[keyOf(resolution)] === undefined,
	);
	const read = new Map();

	if (unread.length > 0) {
		step(`Reading ${plural(unread.length, 'jar')} for the mod ids they declare`);

		const scratch = await mkdtemp(join(tmpdir(), 'ender-ids-'));

		try {
			await pool(
				unread,
				async resolution => {
					const path = resolution.file.localPath ?? join(scratch, basename(resolution.file.filename));

					if (!resolution.file.localPath) {
						await ensureFile({
							url: resolution.file.url,
							path,
							checksum: resolution.file.checksum,
							size: resolution.file.size,
						});
					}

					const ids = [...new Set((await readMods(path).catch(() => [])).map(mod => mod.id).filter(Boolean))];

					read.set(resolution, ids);
					if (keyOf(resolution) !== undefined) known[keyOf(resolution)] = ids;
				},
				{ concurrency: 6 },
			);
		} finally {
			await rm(scratch, { recursive: true, force: true });
		}

		await writeJson(cache, known);
	}

	return resolutions.flatMap(resolution => read.get(resolution) ?? known[keyOf(resolution)] ?? []);
};

/** A mod the game would refuse to load for want of what it requires is not declared; --no-deps declares it alone. */
export const refuseUnplaced = async (resolutions, declared, flags, command, cache) => {
	if (flags.deps === false) return;

	let missing = unplacedOf(resolutions, declared);

	// Only fetched when the names alone leave something unanswered, which is rare.
	if (missing.length > 0) missing = unplacedOf(resolutions, declared, await providedBy(resolutions, cache));

	if (missing.length === 0) return;

	const instance = flags.instance ? ` --instance ${flags.instance}` : '';

	throw new Error(
		`${unplacedMessage(missing, `${command}${instance}`)}\nNothing was added; --no-deps adds it without what it requires.`,
	);
};

/**
 * Takes `dropping` out of an instance, remembering each the pack it follows names, so the pack's updates leave it
 * out; answers those.
 */
export const dropFrom = (manifest, dropping) => {
	const gone = new Set(dropping);
	const fromPack = dropping.filter(entry => manifest.pack?.mods.includes(entryKey(entry)));

	manifest.mods = manifest.mods.filter(entry => !gone.has(entry));

	if (fromPack.length > 0) {
		const own = ownOf(manifest.pack);

		for (const entry of fromPack) delete own.pinned[entryKey(entry)];

		manifest.pack = withOwn(manifest.pack, { ...own, dropped: [...own.dropped, ...fromPack] });
	}

	return fromPack;
};

/**
 * What `ender add` does to a mod the instance already has, or once had from its pack: a version given moves it there,
 * pinned over the pack's when the pack names it; none given takes a pack's mod back to what the pack says, dropped or
 * pinned. Changes `manifest` and answers the line saying so, or undefined when the mod is not one of these.
 */
export const changeOver = (manifest, entry) => {
	const key = entryKey(entry);
	const declared = manifest.mods.find(each => entryKey(each) === key);
	const packs = manifest.pack?.mods.includes(key) ?? false;
	const own = ownOf(manifest.pack);

	if (entry.version !== undefined && declared) {
		if (declared.version === entry.version && !packs) return `${key} is already at ${entry.version}`;

		const was = declared.version;

		declared.version = entry.version;

		if (packs) {
			const pin = { version: entry.version, pack: own.pinned[key]?.pack ?? was ?? null };

			manifest.pack = withOwn(manifest.pack, { ...own, pinned: { ...own.pinned, [key]: pin } });

			return `${key} pinned at ${entry.version} over the pack's${pin.pack ? ` ${pin.pack}` : ''}, through its updates`;
		}

		return `${key} moved to ${entry.version}${was ? `, from ${was}` : ''}`;
	}

	if (!packs) return undefined;

	const dropped = own.dropped.find(each => entryKey(each) === key);

	if (dropped) {
		manifest.mods.push(entry.version === undefined ? dropped : { ...dropped, version: entry.version });
		manifest.pack = withOwn(manifest.pack, { ...own, dropped: own.dropped.filter(each => each !== dropped) });

		return `${key} is back, as the pack has it`;
	}

	if (entry.version === undefined && own.pinned[key]) {
		const { [key]: pin, ...pinned } = own.pinned;

		declared.version = pin.pack ?? undefined;
		manifest.pack = withOwn(manifest.pack, { ...own, pinned });

		return `${key} follows the pack's ${pin.pack ?? 'newest'} again`;
	}

	return undefined;
};

export const add = async ({ positionals, flags }) => {
	const { manifest, config } = await targetInstance(flags.instance);

	if (positionals.length === 0) throw new Error('ender add <mod> [mod...]');

	const existing = new Set(manifest.mods.map(entryKey));
	const added = [];
	const changedOver = [];

	for (const spec of positionals) {
		const entry = await refineModSpec(parseModSpec(spec), { index: config.index });

		// A relative path means something different from every other directory, so it is anchored
		// now, the way --game-dir already is, rather than at each sync.
		if (entry.path) entry.path = resolve(entry.path);

		const change = changeOver(manifest, entry);

		if (change) {
			changedOver.push(change);

			continue;
		}

		if (existing.has(entryKey(entry))) {
			warn(`${spec} is already declared; "${spec}@<version>" moves it to another version`);

			continue;
		}

		existing.add(entryKey(entry));
		added.push(entry);
	}

	for (const line of changedOver) info(`  ${line}`);

	if (added.length === 0) {
		if (changedOver.length === 0) return 0;

		await instances.write(manifest);
		await syncInstance(manifest, config, { withDependencies: flags.deps !== false, flags });

		return 0;
	}

	// Resolved before it is written: a name that cannot be found must not enter the manifest, or
	// every later mod command on this instance fails on a typo nothing will show you.
	const resolutions = await resolveAll(added, contextFor(manifest, config, flags), { withDependencies: false });

	await refuseUnplaced(resolutions, [...manifest.mods, ...added], flags, `ender add ${positionals.join(' ')}`);

	manifest.mods.push(...added);

	await instances.write(manifest);

	step(`Added ${plural(added.length, 'mod')} to ${manifest.name}`);

	await syncInstance(manifest, config, { withDependencies: flags.deps !== false, flags, adding: true });

	// The listing only says who the index's own mods are by: one added from elsewhere needs no download for it
	const fromIndex = added.some(entry => INDEXED.has(entry.source));
	const { authors } = authorsOf(added, fromIndex ? await listing({ index: config.index }).catch(() => []) : []);

	if (authors.length > 0) {
		info(
			paint.dim(
				`  ${plural(authors.length, 'author')} of what you added ${authors.length === 1 ? 'takes' : 'take'} support: ender support says how`,
			),
		);
	}

	return 0;
};

export const drop = async ({ positionals, flags }) => {
	const { manifest, config } = await targetInstance(flags.instance);

	if (positionals.length === 0) throw new Error('ender drop <mod> [mod...]');

	const wanted = new Set(
		await Promise.all(
			positionals.map(async spec => {
				const entry = await leniently(spec, config);

				if (entry.path) entry.path = resolve(entry.path);

				return entryKey(entry);
			}),
		),
	);
	// Path and url entries carry no id. Without the filter every one of them matches `undefined`
	// and a single unrelated argument drops the lot.
	const byId = new Set(positionals.map(spec => parseModSpec(spec).id).filter(Boolean));

	const kept = manifest.mods.filter(entry => !wanted.has(entryKey(entry)) && !byId.has(entry.id));
	const dropped = manifest.mods.length - kept.length;

	if (dropped === 0) {
		warn('Nothing matched. "ender info" lists what is declared.');

		return 1;
	}

	const fromPack = dropFrom(
		manifest,
		manifest.mods.filter(entry => !kept.includes(entry)),
	);

	await instances.write(manifest);

	step(`Dropped ${plural(dropped, 'mod')} from ${manifest.name}`);

	for (const entry of fromPack) {
		info(
			paint.dim(`  ${entryKey(entry)} stays dropped as the pack updates; "ender add" with it follows the pack's again`),
		);
	}

	await syncInstance(manifest, config, { withDependencies: flags.deps !== false, flags });

	return 0;
};

/**
 * The pins an update releases: those set beside a pack, never the pack's own nor one held, and of `targeted` alone
 * when given.
 */
export const releasePins = (manifest, targeted) => {
	const packed = new Set(manifest.pack?.mods ?? []);
	let unpinned = 0;
	const mods = manifest.mods.map(entry => {
		if (entry.version === undefined || entry.hold || packed.has(entryKey(entry))) return entry;
		if (targeted && !targeted.has(entry.id)) return entry;

		++unpinned;

		return { ...entry, version: undefined };
	});

	return { mods, unpinned };
};

/**
 * ender hold [mod...] [--release]: keeps declared mods at the build they have through every update, or with --release
 * lets an update move them again; with none named, lists what is held. A pack's mod is held by a pin over the pack's,
 * which ender add sets.
 */
export const hold = async ({ positionals, flags }) => {
	const { manifest } = await targetInstance(flags.instance);
	const spelled = entry => specFor(entry.source, entry.id ?? entry.path ?? entry.url);

	if (positionals.length === 0) {
		const held = manifest.mods
			.filter(entry => entry.hold)
			.map(entry => ({ key: entryKey(entry), version: entry.version }));

		if (flags.json) console.log(JSON.stringify(held, undefined, '\t'));
		else if (held.length === 0) info(`${manifest.name} holds no mod; "ender hold <mod>" holds one at its build`);
		else for (const { key, version } of held) info(`${key} ${version}`);

		return 0;
	}

	const versions = new Map((await instances.readLock(manifest.name)).mods.map(mod => [mod.key, mod.version]));
	const packed = new Set(manifest.pack?.mods ?? []);
	const refused = [];
	const changed = [];

	for (const spec of positionals) {
		const named = parseModSpec(spec);
		const entry = manifest.mods.find(each => entryKey(each) === entryKey(named) || (named.id && each.id === named.id));
		const version = entry?.version ?? versions.get(entry && entryKey(entry));

		if (entry === undefined) refused.push(`${spec} is not declared in ${manifest.name}; "ender info" lists what is`);
		else if (flags.release) {
			delete entry.hold;
			changed.push(`${spelled(entry)} is no longer held; an update moves it from ${entry.version ?? 'its build'}`);
		} else if (packed.has(entryKey(entry))) {
			refused.push(
				`${spelled(entry)} is the pack's: "ender add ${spelled(entry)}@${version}" holds it over the pack's through its updates`,
			);
		} else if (version === undefined)
			refused.push(`${spelled(entry)} has no build installed to hold it at; sync first`);
		else {
			entry.version = version;
			entry.hold = true;
			changed.push(`${spelled(entry)} held at ${version}; "ender hold --release ${spelled(entry)}" lets it move`);
		}
	}

	if (changed.length > 0) await instances.write(manifest);

	for (const line of changed) done(line);
	for (const line of refused) fail(line);

	return refused.length > 0 ? 1 : 0;
};

/**
 * Read, while an update's pack is, what placing indexed mods' dependencies needs: providers.json, the largest file an
 * update reads, and the manifest naming the index's data shape. Never the listing, five times larger, which only a
 * search or a mod named by its id alone needs, and which an index without providers.json is read for when it is.
 */
export const readAhead = (manifest, config) => {
	if (!manifest.mods.some(entry => INDEXED.has(entry.source))) return;

	const context = { index: config.index };

	providers(context).catch(() => {});
	checkShape(context).catch(() => {});
};

/**
 * The mods of an instance with no build for `minecraft`, each with what its source said, as `ender bump` checks before
 * moving. A jar on disk or behind a link is not asked: nothing says what game version it fits.
 */
export const withoutBuildFor = async (manifest, config, minecraft, { resolve = resolveEntry } = {}) => {
	const context = contextFor({ ...manifest, minecraft }, config);
	const asked = manifest.mods.filter(entry => entry.source !== 'local' && entry.source !== 'url');
	const outcomes = await pool(asked, async entry => {
		try {
			await resolve({ ...entry, version: undefined }, context);

			return undefined;
		} catch (error) {
			return { key: entryKey(entry), spec: specFor(entry.source, entry.id), reason: error.message };
		}
	});

	return outcomes.filter(Boolean);
};

/**
 * A pack that moved the instance to another game or loader, whose mods then could not be brought along, leaves it where
 * it was: its mods are still those of the version it was on, and the game refuses to start with them on another.
 */
const stayOn = async (before, manifest, error) => {
	const moved =
		manifest.minecraft !== before.minecraft ||
		manifest.loader?.version !== before.loader?.version ||
		manifest.loader?.type !== before.loader?.type;

	if (moved) {
		const to = `Minecraft ${manifest.minecraft}`;

		manifest.minecraft = before.minecraft;
		manifest.loader = before.loader;
		await instances.write(manifest);

		throw new Error(
			`${error.message}; ${manifest.name} stays on Minecraft ${before.minecraft} until its mods can move to ${to}`,
			{ cause: error },
		);
	}

	throw error;
};

/** Takes back each mod set aside for want of a build on the instance's game version that now has one. */
const bringBack = async (manifest, config) => {
	const aside = manifest.mods.filter(entry => entry.setAside);

	if (aside.length === 0) return;

	const still = new Set(
		(await withoutBuildFor({ ...manifest, mods: aside }, config, manifest.minecraft)).map(({ key }) => key),
	);

	for (const entry of aside.filter(each => !still.has(entryKey(each)))) {
		delete entry.setAside;
		info(`  ${specFor(entry.source, entry.id)} has a build for ${manifest.minecraft} now, so it is back`);
	}
};

/**
 * The instance's pack read again. On the way to `starting` it, a pack that cannot be fetched leaves the list last read
 * from it, whose mods still update. An instance that has never read its pack has no such list, and updating it would
 * take its mods away.
 */
const packNow = async (manifest, config, { dry, starting }) => {
	try {
		return await refreshFromPack(manifest, config, { dry });
	} catch (error) {
		if (!starting || !(error instanceof PackUnread) || !manifest.pack.mods?.length) throw error;

		const unread = `The pack could not be read (${error.message})`;

		warn(`${unread}; updating the mods it named last time`);

		return { added: [], dropped: [], unread };
	}
};

/**
 * Bring an instance's mods to the newest builds that fit: a pack-made instance first takes its pack's newest word, and
 * the pins released are those set beside the pack, never the pack's own, or `targeted` alone when given.
 */
export const updateInstance = async (manifest, config, { targeted, flags = {}, starting = false } = {}) => {
	let packChanges = 0;
	let unread;
	const before = { minecraft: manifest.minecraft, loader: manifest.loader };

	readAhead(manifest, config);

	if (manifest.pack) {
		const { added, dropped, moved, files, servers, letGo = [], ...rest } = await packNow(manifest, config, { starting });

		unread = rest.unread;

		packChanges =
			added.length +
			dropped.length +
			(moved ? 1 : 0) +
			(files?.written.length ?? 0) +
			(servers ? servers.added.length + servers.removed.length : 0);

		if (manifest.pack.revision) {
			info(
				paint.dim(
					`  holds the pack at ${manifest.pack.revision.slice(0, 7)}; "ender revision" lists newer versions, "ender revision latest" follows the newest`,
				),
			);
		}

		if (moved) info(`  the pack moved to ${paint.green(moved)}`);
		for (const key of added) info(`  ${paint.green('+')} ${key}`);
		for (const key of dropped) info(`  ${paint.red('-')} ${key}`);
		for (const key of letGo) info(paint.dim(`  the pack no longer has ${key}, so your change to it is let go`));
		for (const file of files?.written ?? []) info(`  ${paint.green('~')} ${file}`);
		for (const server of servers?.added ?? []) info(`  ${paint.green('+')} server ${server.name} (${server.address})`);
		for (const address of servers?.removed ?? []) info(`  ${paint.red('-')} server ${address}`);

		if (files?.kept.length > 0) {
			info(
				paint.dim(
					`  kept your own ${plural(files.kept.length, 'file')} the pack changed: ${files.kept.join(', ')}; delete one to take the pack's`,
				),
			);
		}
	}

	await bringBack(manifest, config);

	const { mods, unpinned } = releasePins(manifest, targeted);

	manifest.mods = mods;
	await instances.write(manifest);

	step(`Updating ${manifest.name}${unpinned > 0 ? ` (${plural(unpinned, 'pin')} released)` : ''}`);

	const versions = new Map((await instances.readLock(manifest.name)).mods.map(mod => [mod.key, mod.version]));
	let synced;

	try {
		synced = await syncInstance(manifest, config, { withDependencies: flags.deps !== false, flags });
	} catch (error) {
		await stayOn(before, manifest, error);
	}

	const { lock, failures } = synced;
	const changed = lock.mods.filter(mod => versions.get(mod.key) !== undefined && versions.get(mod.key) !== mod.version);

	for (const mod of changed) info(`  ${mod.name} ${paint.dim(versions.get(mod.key))} -> ${paint.green(mod.version)}`);

	return { changed, failures, current: changed.length === 0 && packChanges === 0, ...(unread ? { unread } : {}) };
};

/**
 * What an update would change, found without changing anything: the pack read again and every mod resolved, against
 * what is installed. Answers the pack's word, the move to another game version if any, the mods' changes as
 * lockChanges gives them, and the mods that could not be resolved.
 */
export const previewUpdate = async (manifest, config, { targeted, resolve = resolveAll, starting = false } = {}) => {
	const planned = structuredClone(manifest);
	const pack = planned.pack ? await packNow(planned, config, { dry: true, starting }) : undefined;

	planned.mods = releasePins(planned, targeted).mods;

	const failures = [];
	const wanted = planned.mods.filter(isWanted(planned));
	const resolutions = await resolve(wanted, contextFor(planned, config), { withDependencies: true }).catch(error => {
		failures.push(error.message);

		return [];
	});
	const lock = await instances.readLock(manifest.name);
	const after = failures.length > 0 ? lock : { mods: resolutions.map(({ key, version }) => ({ key, version })) };

	return {
		...(pack?.moved ? { moved: pack.moved } : {}),
		...(pack?.letGo ? { letGo: pack.letGo } : {}),
		changes: lockChanges(lock, after),
		failures,
	};
};

/** The lines a preview of an update is said in, as the terminal shows them and a review asks about. */
export const previewLines = preview => [
	...(preview.moved ? [`the pack moves to ${preview.moved}`] : []),
	...preview.changes.changed.map(({ key, from, to }) => `~ ${key} ${from} -> ${to}`),
	...preview.changes.added.map(({ key, version }) => `+ ${key} ${version ?? ''}`.trimEnd()),
	...preview.changes.removed.map(({ key, version }) => `- ${key} ${version ?? ''}`.trimEnd()),
	...(preview.letGo ?? []).map(key => `the pack no longer has ${key}, so your change to it is let go`),
	...preview.failures.map(message => `could not be resolved: ${message}`),
];

/** What an update says it did. */
export const updatedLine = ({ changed, current }, { held = false } = {}) => {
	if (current) return 'Everything was already current';
	if (changed.length > 0) return `${plural(changed.length, 'mod')} updated`;

	return held ? 'Updated to the version of the pack it holds' : "Updated to the pack's newest list";
};

export const update = async ({ positionals, flags }) => {
	const { manifest, config } = await targetInstance(flags.instance);
	const targeted =
		positionals.length > 0
			? new Set(
					(
						await Promise.all(
							positionals.map(async spec => [parseModSpec(spec).id, (await leniently(spec, config)).id]),
						)
					).flat(),
				)
			: undefined;

	if (flags.check) {
		step(`Asking what an update would change in ${manifest.name}; nothing is installed`);

		const preview = await previewUpdate(manifest, config, { targeted });
		const lines = previewLines(preview);

		if (flags.json) {
			console.log(JSON.stringify(preview, undefined, '\t'));
		} else if (lines.length === 0) {
			done(`${manifest.name} is current; an update would change nothing`);
		} else {
			for (const line of lines) info(`  ${line}`);
		}

		return preview.failures.length > 0 ? 1 : 0;
	}

	const result = await updateInstance(manifest, config, { targeted, flags });

	done(updatedLine(result, { held: Boolean(manifest.pack?.revision) }));

	return result.failures.length > 0 ? 1 : 0;
};

/**
 * Update an instance, and its pack, on the way to starting it. An update that fails says what failed and starts the
 * mods already installed: a game or server that will not start because a host is down is worse than one a day behind.
 */
export { UPDATE_WAITING } from '../review';

/** Whether an instance's player reviews what an update would change before it is installed: its own word, or ender's. */
export const reviewsUpdates = (manifest, config) => manifest.reviewUpdates ?? config.reviewUpdates ?? false;

const askLine = async question => {
	process.stdout.write(question);

	for await (const line of console) return line;

	return '';
};

/**
 * For a player who reviews updates: what the update would change, and whether to take it. Asked at a terminal; with
 * none to ask at, as from ender web or a desktop button, the update waits, and the launch goes on with what is
 * installed. Answers whether to update.
 */
export const reviewUpdate = async (
	manifest,
	config,
	{ ask = askLine, interactive = Boolean(process.stdin.isTTY), resolve } = {},
) => {
	step(`Reading what an update would change in ${manifest.name}, for you to review`);

	const preview = await previewUpdate(manifest, config, { resolve, starting: true });
	const lines = previewLines(preview);

	if (lines.length === 0) return true;

	step(wouldChange(manifest.name));

	for (const line of lines) info(`  ${line}`);

	if (interactive && /^\s*(y|yes)?\s*$/i.test(await ask('Update before launching? [Y/n] '))) return true;

	const going = manifest.type === 'server' ? 'ender server start' : 'ender launch';

	info(`${UPDATE_WAITING}: "${going} ${manifest.name} --update --reviewed" takes it`);

	return false;
};

/** Answers what the update missed, in words for the player, or undefined when it missed nothing. */
export const updateBeforeStart = async (manifest, config, flags) => {
	const going = manifest.type === 'server' ? 'starting' : 'launching';

	// One ender starts a sleeping server for every wake, days after it last read the index
	forgetLoaded();

	if (reviewsUpdates(manifest, config) && !flags.reviewed) {
		let missed;
		const taking = await reviewUpdate(manifest, config).catch(error => {
			missed = `What an update would change could not be read (${error.message})`;
			warn(`${missed}; ${going} with what is installed`);

			return false;
		});

		if (!taking) return missed;
	}

	try {
		const result = await updateInstance(manifest, config, { flags, starting: true });

		if (result.failures.length > 0) {
			const missed = `${plural(result.failures.length, 'mod')} did not update`;

			warn(`${missed}; ${going} with what is installed`);

			return result.unread ? `${result.unread}, and ${missed}` : missed;
		}

		done(updatedLine(result, { held: Boolean(manifest.pack?.revision) }));

		return result.unread;
	} catch (error) {
		const missed = `The update did not run (${error.message})`;

		warn(`${missed}; ${going} with what is installed`);

		return missed;
	}
};

const FOLLOW_USAGE =
	'ender follow <pack> [--instance name] [--keep]: a gist link or gist:id, gh:owner/repo, an https link, or an ender pack, packwiz pack or CurseForge instance file';

/**
 * An instance set to follow a pack: its own choices give way to the pack's unless kept. Following the pack it already
 * follows changes nothing, so following again is only an update. Answers the choices that gave way.
 */
export const startFollowing = (manifest, source, { keep = false } = {}) => {
	if (manifest.pack?.source === source) return [];

	const given = keep ? [] : manifest.mods.map(entryKey);

	manifest.pack = { source, mods: [] };
	if (!keep) manifest.mods = [];

	return given;
};

/** Have an instance follow a pack, keeping its game directory and worlds: from here every update reads the pack first. */
export const follow = async ({ positionals, flags }) => {
	const [wanted] = positionals;

	if (wanted === undefined) throw new Error(FOLLOW_USAGE);
	if (!isRemote(wanted) && !(await Bun.file(resolve(wanted)).exists())) throw new Error(`No such pack: ${wanted}`);

	const { manifest, config } = await targetInstance(flags.instance);
	const source = sourceOf(wanted);
	const following = manifest.pack?.source === source;
	const given = startFollowing(manifest, source, { keep: flags.keep });

	if (!following) step(`${manifest.name} follows ${source} now`);

	if (flags.sync === false) {
		await instances.write(manifest);

		if (!following) info(paint.dim('  its next update, or start with --update, fetches what the pack names'));

		return 0;
	}

	const result = await updateInstance(manifest, config, { flags });
	const followed = new Set(manifest.pack.mods);

	for (const key of given.filter(each => !followed.has(each))) {
		info(`  ${paint.red('-')} ${key} ${paint.dim('(chosen here, and not in the pack)')}`);
	}

	done(updatedLine(result, { held: Boolean(manifest.pack?.revision) }));

	return result.failures.length > 0 ? 1 : 0;
};

const REVISION_USAGE = 'ender revision [<revision> | latest] [--instance name]';

const localDay = at => (at ? new Date(at).toLocaleDateString('en-CA') : '');

/** One revision as a line: its id, the day it was saved here, and what it plays on. */
const revisionLine = (found, marks) =>
	[
		found.revision.slice(0, 7),
		localDay(found.at),
		found.unreadable
			? paint.dim('unreadable')
			: `Minecraft ${found.minecraft}${found.version ? `, pack ${found.version}` : ''}${found.mods === undefined ? '' : `, ${plural(found.mods, 'mod')}`}`,
		marks.length > 0 ? paint.bold(`(${marks.join(', ')})`) : '',
	]
		.filter(Boolean)
		.join('  ');

/**
 * The versions of the pack an instance follows, from its gist or repository, and which it plays: the newest, or one held until the player is
 * ready to move on. Holding one syncs the instance to it; `latest` follows the newest again.
 */
export const revision = async ({ positionals, flags }) => {
	const [wanted] = positionals;
	const { manifest, config } = await targetInstance(flags.instance);
	const listing = manifest.pack ? packRevisions(manifest.pack.source) : undefined;

	if (listing === undefined) {
		throw new Error(
			manifest.pack
				? `${manifest.name} follows ${manifest.pack.source}; only a pack in a gist or a GitHub repository keeps versions to choose between`
				: `${manifest.name} follows no pack`,
		);
	}

	const revisions = await listing;
	const held = manifest.pack.revision;
	const playing = held ?? revisions[0]?.revision;

	if (wanted === undefined) {
		if (flags.json) {
			info(JSON.stringify({ source: manifest.pack.source, held: held ?? null, revisions }));

			return 0;
		}

		info(`${paint.bold(manifest.name)} ${held ? 'holds a version of' : 'follows the newest'} ${manifest.pack.source}`);

		for (const found of revisions) {
			const marks = [
				...(found.revision === revisions[0].revision ? ['newest'] : []),
				...(found.revision === playing ? [held ? 'held' : 'playing'] : []),
			];

			info(`  ${revisionLine(found, marks)}`);
			if (found.changes) info(paint.dim(`           ${changesLine(found.changes)}`));
		}

		if (held && !revisions.some(found => found.revision === held))
			info(`  ${held.slice(0, 7)}  ${paint.bold('(held, older than the versions listed)')}`);

		return 0;
	}

	if (wanted === 'latest') {
		if (!held) {
			done(`${manifest.name} already follows the newest version of its pack`);

			return 0;
		}

		delete manifest.pack.revision;
		step(`${manifest.name} follows the newest version of its pack again`);
	} else {
		const matching = /^[0-9a-f]{7,40}$/.test(wanted)
			? revisions.filter(found => found.revision.startsWith(wanted))
			: [];

		if (matching.length !== 1) {
			throw new Error(
				`${wanted} is ${matching.length > 1 ? 'more than one' : 'none'} of the versions "ender revision" lists; ${REVISION_USAGE}`,
			);
		}

		const [chosen] = matching;

		if (chosen.unreadable) throw new Error(`Version ${wanted} of the pack could not be read`);

		manifest.pack.revision = chosen.revision;
		step(`${manifest.name} holds the pack as it was on ${localDay(chosen.at)}: Minecraft ${chosen.minecraft}`);

		if (chosen.minecraft.localeCompare(manifest.minecraft, 'en', { numeric: true }) < 0) {
			warn(
				`That takes ${manifest.name} back from Minecraft ${manifest.minecraft} to ${chosen.minecraft}: a world already played on ${manifest.minecraft} may not open on ${chosen.minecraft}, so Minecraft offers to back it up first`,
			);
		}
	}

	const result = await updateInstance(manifest, config, { flags });

	done(
		manifest.pack.revision
			? `${manifest.name} plays its pack as it was on ${localDay(revisions.find(found => found.revision === manifest.pack.revision)?.at)}, on Minecraft ${manifest.minecraft}`
			: `${manifest.name} plays the newest version of its pack, on Minecraft ${manifest.minecraft}`,
	);

	return result.failures.length > 0 ? 1 : 0;
};

export const search = async ({ positionals, flags }) => {
	const query = positionals.join(' ');

	if (query === '') throw new Error('ender search <query>');

	let minecraft = flags.minecraft;
	let loader = flags.loader;
	const config = await readConfig();

	if (flags.instance !== undefined || (minecraft === undefined && flags.any !== true)) {
		try {
			const { manifest } = await targetInstance(flags.instance);

			minecraft ??= manifest.minecraft;
			loader ??= manifest.loader?.type === 'vanilla' ? undefined : manifest.loader?.type;
		} catch {
			// Searching without an instance is fine; it just cannot narrow by version.
		}
	}

	// `github` searched the index before the index covered more than GitHub.
	const wanted = flags.source ? [flags.source === 'github' ? 'index' : flags.source] : Object.keys(sources);
	let printed = 0;

	for (const name of wanted) {
		const source = sources[name];

		if (source === undefined) throw new Error(`Unknown source "${name}"`);

		let hits;

		try {
			hits = await source.search(query, {
				minecraft,
				loader,
				limit: flags.limit,
				key: config.curseforgeKey,
				githubToken: config.githubToken,
				index: config.index,
			});
		} catch (error) {
			fail(`${source.label}: ${error.message}`);

			continue;
		}

		if (hits.length === 0) continue;

		const scope = `${minecraft ?? 'any version'} / ${loader ?? 'any loader'}`;
		const note = hits[0]?.exact ? ' :: exact slug, there is no keyless search' : '';

		info(`${paint.bold(source.label)} ${paint.dim(scope + note)}`);

		for (const hit of hits) {
			const count = `${hit.downloads.toLocaleString()} ${hit.stars ? 'stars' : 'downloads'}`;

			info(`  ${paint.cyan(specFor(hit.source, hit.id))} ${paint.dim(hit.note ? `${count} · ${hit.note}` : count)}`);
			info(`    ${hit.name} ${paint.dim('--')} ${hit.description?.slice(0, 90) ?? ''}`);
		}

		printed += hits.length;
	}

	if (printed === 0) info('Nothing matched.');

	return 0;
};

/** The index's key for an installed mod from a repository, under which its author's explanations are kept. */
const repositoryKey = mod => (REPOSITORY_SOURCES.has(mod?.source) ? `${mod.source}:${mod.id}` : undefined);

/**
 * The jars a scan covers, each with the index's key for its mod when it is one installed from a repository: jar files
 * named by path, installed mods named by file, id or key, or else all of mods/.
 */
const scanTargets = async (positionals, flags) => {
	const onDisk = await Promise.all(positionals.map(target => Bun.file(resolve(target)).exists()));

	if (positionals.length > 0 && onDisk.every(Boolean)) return positionals.map(target => ({ path: resolve(target) }));

	const { manifest } = await targetInstance(flags.instance);
	const directory = instances.modsDir(manifest);
	const { mods } = await instances.readLock(manifest.name);
	const byFile = new Map(mods.map(mod => [mod.filename, mod]));

	if (positionals.length === 0) {
		return (await readdir(directory).catch(() => []))
			.filter(file => file.endsWith('.jar'))
			.sort()
			.map(file => ({ path: join(directory, file), key: repositoryKey(byFile.get(file)) }));
	}

	return positionals.map((target, index) => {
		if (onDisk[index]) return { path: resolve(target) };

		const match = mods.find(mod => [mod.filename, mod.id, mod.key].includes(target));

		if (match === undefined) throw new Error(`${target} is neither a jar file nor a mod installed in ${manifest.name}`);

		return { path: join(directory, match.filename), key: repositoryKey(match) };
	});
};

/** An author's explanation under the finding it answers, said to be theirs: the index looked it over, but not into it. */
const authorsWord = note =>
	note &&
	info(
		paint.dim(
			`  ${''.padEnd(12)} its author, ${note.by}${note.release ? `, for ${note.release}` : ''}: ${note.text.replaceAll('\n', ' ')} (their words, not checked)`,
		),
	);

/** What each jar's code can reach: one line per jar for a whole mods/, the evidence for named ones. */
export const scan = async ({ positionals, flags }) => {
	const targets = await scanTargets(positionals, flags);
	const detailed = positionals.length > 0;
	const results = [];
	let failed = 0;
	const explained =
		detailed && targets.some(({ key }) => key)
			? await explanations({ index: (await readConfig()).index }).catch(() => ({}))
			: {};

	if (targets.length > 3) step(`Scanning ${plural(targets.length, 'jar')}`);

	for (const { path, key } of targets) {
		try {
			results.push({ path, findings: await scanJar(path), notes: explained[key] ?? {} });
		} catch (error) {
			fail(`${basename(path)} :: ${error.message}`);

			++failed;
		}
	}

	if (flags.json) {
		info(JSON.stringify(Object.fromEntries(results.map(({ path, findings }) => [path, findings])), undefined, '\t'));

		return failed > 0 ? 1 : 0;
	}

	for (const { path, findings, notes } of results) {
		const reach = Object.keys(findings.capabilities);
		const hosts = Object.keys(findings.hosts);

		const warnings = [...Object.keys(findings.signals), ...(findings.hidden.length > 0 ? ['hidden'] : [])];
		const secrets = Object.keys(findings.secrets);

		info(
			[
				paint.bold(basename(path)),
				reach.length > 0 ? reach.join(' ') : paint.dim('reaches none of exec, classloading, native, network, unsafe'),
				warnings.length > 0 && `warns of ${warnings.join(' ')}`,
				secrets.length > 0 && paint.bold(`names where other programs keep logins: ${secrets.join(' ')}`),
			]
				.filter(Boolean)
				.join(' '),
		);

		if (!detailed) continue;

		for (const [capability, classes] of Object.entries(findings.capabilities)) {
			info(`  ${capability.padEnd(12)} ${evidence(classes)}`);
			authorsWord(notes[capability]);
		}
		for (const [signal, classes] of Object.entries(findings.signals)) {
			info(`  ${signal.padEnd(12)} ${evidence(classes)}`);
			authorsWord(notes[signal]);
		}
		for (const [store, classes] of Object.entries(findings.secrets))
			info(`  ${paint.bold(`secrets:${store}`.padEnd(12))} ${evidence(classes)}`);
		if (Object.keys(findings.secrets).length > 0) authorsWord(notes.secrets);
		if (findings.hidden.length > 0) {
			info(`  ${'hidden'.padEnd(12)} ${findings.hidden.join(' ')}`);
			authorsWord(notes.hidden);
		}
		if (hosts.length > 0) {
			info(`  ${'hosts'.padEnd(12)} ${hosts.join(' ')}`);
			authorsWord(notes.hosts);
		}
		if (findings.unreadable.length > 0) info(`  ${'unreadable'.padEnd(12)} ${findings.unreadable.join(' ')}`);

		info(
			paint.dim(
				`  ${plural(findings.classes, 'class', 'es')}, ${plural(findings.jars.length, 'nested jar')}, scanner version ${findings.version}`,
			),
		);
	}

	if (detailed && results.length > 0) info(paint.dim(`What each finding means: ${FINDINGS_PAGE}`));

	return failed > 0 ? 1 : 0;
};

export { parseModSpec, refineModSpec } from './context';

const REPOSITORY_SOURCES = new Set(['github', 'codeberg', 'gitlab']);

/**
 * Who made the mods an instance holds and how each takes support, author by author, from the index; and which mods
 * the index knows no way to support. Mods from Modrinth or CurseForge are counted apart: those sites pay their authors
 * themselves, and their pages say how else to.
 */
export const authorsOf = (mods, entries) => {
	const byRepository = new Map(entries.map(entry => [`${entry.host ?? 'github'}:${entry.repo}`, entry]));
	const authors = new Map();
	const unsupported = [];
	const elsewhere = [];
	const seen = new Set();

	for (const mod of mods) {
		const key = `${mod.source}:${mod.id}`;

		if (seen.has(key)) continue;
		seen.add(key);

		if (!REPOSITORY_SOURCES.has(mod.source)) {
			if (mod.source === 'modrinth' || mod.source === 'curseforge') elsewhere.push(key);

			continue;
		}

		const entry = byRepository.get(key);
		const links = entry ? supportOf(entry) : [];

		if (links.length === 0) {
			unsupported.push(mod.id);

			continue;
		}

		const owner = `${mod.source}:${ownerName(entry)}`;
		const author = authors.get(owner) ?? { owner: ownerName(entry), host: mod.source, links: [], mods: [] };

		for (const link of links) if (!author.links.some(known => known.url === link.url)) author.links.push(link);
		author.mods.push(entry.repo);
		authors.set(owner, author);
	}

	return { authors: [...authors.values()].sort((a, b) => b.mods.length - a.mods.length), unsupported, elsewhere };
};

const makersOf = async (manifest, config) => {
	const lock = await instances.readLock(manifest.name);

	return authorsOf([...manifest.mods, ...lock.mods], await listing({ index: config.index }));
};

/** The authors of an instance's mods who take support, said in the terminal and as a notice; none when none do. */
const nameTheMakers = async (manifest, config, hours, notify) => {
	let authors;

	try {
		({ authors } = await makersOf(manifest, config));
	} catch (error) {
		warn(`The index could not say who made ${manifest.name}'s mods: ${error.message}`);

		return;
	}

	if (authors.length === 0) return;

	const takeSupport =
		authors.length === 1
			? 'One author of its mods takes support'
			: `${authors.length} authors of its mods take support`;

	info(`${hours} hours in ${manifest.name}. ${takeSupport}: ender support -i ${manifest.name}`);
	await notify?.(`${hours} hours in ${manifest.name}`, `${takeSupport}. Its card in ender web names them.`);
};

/**
 * What the closing game says once an instance's play passes `hours`, a mark in THANK_AT: who made its mods, and a star
 * for ender itself unless the account ender signs in with has given one.
 */
export const thankTheMakers = async (
	manifest,
	config,
	hours,
	notify,
	{ starredEnder = () => hasStarred(ENDER_REPOSITORY) } = {},
) => {
	await nameTheMakers(manifest, config, hours, notify);

	if ((await starredEnder().catch(() => undefined)) === true) return;

	info(`A star on GitHub helps other players find ender: https://github.com/${ENDER_REPOSITORY}`);
};

export const support = async ({ flags }) => {
	const { manifest, config } = await targetInstance(flags.instance);
	const found = await makersOf(manifest, config);

	if (flags.json) {
		info(JSON.stringify(found));

		return 0;
	}

	if (found.authors.length === 0)
		info(`No author of a mod in ${manifest.name} lists a way to support them that the index knows of.`);
	else info(paint.bold(`Support the authors of ${manifest.name}'s mods`));

	for (const author of found.authors) {
		const mods = author.mods.map(repo => repo.split('/')[1]);
		const named = mods.length > 3 ? `${mods.slice(0, 3).join(', ')} +${mods.length - 3}` : mods.join(', ');

		info(`  ${paint.cyan(author.owner)} ${paint.dim(`(${named})`)}`);

		for (const link of author.links) info(`    ${link.label.padEnd(16)} ${link.url}`);
	}

	if (found.unsupported.length > 0) {
		info(
			paint.dim(`  ${plural(found.unsupported.length, 'mod')} list no way to support their author the index knows of`),
		);
	}

	if (found.elsewhere.length > 0) {
		info(
			paint.dim(
				`  ${plural(found.elsewhere.length, 'mod')} from Modrinth or CurseForge, which pay their authors themselves`,
			),
		);
	}

	return 0;
};

/**
 * Ask the index to list a mod now, rather than when its discovery finds it, or to read a listed mod's new release now,
 * rather than at its next hourly crawl, as the GitHub account ender signs in with: the index crawls it within minutes
 * and answers on the issue.
 */
export const submit = async ({ positionals, flags }, { file = fileIndexIssue } = {}) => {
	const [named] = positionals;
	const link = named && modLink(named);

	if (!link) {
		fail(
			named
				? `${named} is not a repository the index can list: name it gh:owner/repo, cb:owner/repo, gl:group/project, or by its link`
				: 'ender submit <gh:owner/repo | link>',
		);

		return 2;
	}

	const filed = await file('mod', link);

	if (flags.json) {
		info(JSON.stringify(filed));

		return 0;
	}

	done(
		filed.before
			? `Asked the index about ${link} already, and it has not answered yet: ${filed.url}`
			: `Asked the index to list ${link}, or read its new release if it lists it already: ${filed.url}. It is crawled within a few minutes, and the issue says what it read or why not`,
	);

	return 0;
};

/** Each optional entry an instance declares, mods and packs alike, with whether it is on. */
export const offeredIn = manifest => {
	const chosen = new Set(manifest.chosen ?? []);

	return ['mods', 'resourcepacks', 'shaderpacks'].flatMap(kind =>
		(manifest[kind] ?? [])
			.filter(entry => entry.optional)
			.map(entry => ({ kind, key: entryKey(entry), description: entry.description, on: chosen.has(entryKey(entry)) })),
	);
};

/**
 * The optional entries a pack offers, listed, or turned on or off by name: by their key, or by the id or slug alone.
 * A change is installed or removed at the next sync, which this runs.
 */
export const optional = async ({ positionals, flags }) => {
	const { manifest, config } = await targetInstance(flags.instance);
	const [action, ...names] = positionals;
	const offered = offeredIn(manifest);

	if (action === undefined) {
		if (flags.json) {
			console.log(JSON.stringify(offered, null, 2));

			return 0;
		}

		if (offered.length === 0) {
			info(`${manifest.name} has nothing optional`);

			return 0;
		}

		for (const item of offered) {
			info(
				`${item.on ? paint.green('on ') : paint.dim('off')} ${item.key}${item.kind === 'mods' ? '' : paint.dim(` (${item.kind})`)}${item.description ? paint.dim(`  ${item.description}`) : ''}`,
			);
		}

		return 0;
	}

	if (!['on', 'off'].includes(action) || names.length === 0) throw new Error('ender optional [on|off <mod> [mod...]]');

	const matched = names.map(name => {
		const found = offered.filter(item => item.key === name || item.key.split(':').slice(1).join(':') === name);

		if (found.length !== 1) {
			throw new Error(
				found.length === 0
					? `${name} is not optional in ${manifest.name}; "ender optional" lists what is`
					: `${name} names more than one optional entry: ${found.map(item => item.key).join(', ')}`,
			);
		}

		return found[0].key;
	});
	const chosen = new Set(manifest.chosen ?? []);

	for (const key of matched) {
		if (action === 'on') chosen.add(key);
		else chosen.delete(key);
	}

	manifest.chosen = [...chosen];
	await instances.write(manifest);
	done(`${action === 'on' ? 'Turned on' : 'Turned off'} ${matched.join(', ')} in ${manifest.name}`);

	const { failures } = await syncInstance(manifest, config, { flags });

	return failures.length > 0 ? 1 : 0;
};
