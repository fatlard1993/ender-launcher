import { mkdir } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';

import { readConfig } from '../config';
import { fetchJson, fetchWithRetry } from '../download';
import * as instances from '../instance';
import { ENDER_PACK } from '../instance/enderPack';
import { identifyMods } from '../instance/import';
import { CURSEFORGE_INSTANCE } from '../instance/curseforgeInstance';
import { CURSEFORGE_MANIFEST } from '../instance/curseforgeManifest';
import { detectPack, readPack, updateOverrides } from '../instance/pack';
import { placeServers } from '../instance/servers';
import { LOADER_SERVICES } from '../meta/resolve';
import { entryKey } from '../mods';
import { newestAsset } from '../mods/github';
import { step } from '../out';
import { paths } from '../paths';
import { writeZip } from '../zipWriter';
import { parseModSpec, refineModSpec } from './context';

/** A repository named as `gh:owner/repo`. */
/** A pack's repository on GitHub, neither part dots alone, which would climb out of the address it is put in. */
export const REPOSITORY = /^(?:gh:|github:)((?!\.+\/)[\w.-]+\/(?!\.+$)[\w.-]+)$/;

/** A gist by `gist:id`, `gist:owner/id`, or any of its links: its page, or a raw file at any revision. */
const GIST =
	/^(?:gist:(?:[\w-]+\/)?|https:\/\/gist\.github(?:usercontent)?\.com\/(?:[\w-]+\/)?)([\da-f]{20,40})(?:[/?#].*)?$/i;

export const gistOf = target => target.match(GIST)?.[1]?.toLowerCase();

/**
 * Where a pack is read from again to update an instance made from it: a gist by its id, whose newest revision is read
 * whichever link was given, a repository by name, a link as it is, and a file by its full path.
 */
export const sourceOf = target => {
	const gist = gistOf(target);

	if (gist) return `gist:${gist}`;
	if (REPOSITORY.test(target) || /^https?:\/\//.test(target)) return target;

	return resolve(target);
};

/** Whether import fetches this rather than reading it from disk. */
export const isRemote = target => Boolean(gistOf(target)) || REPOSITORY.test(target) || /^https?:\/\//.test(target);

const download = async (url, name) => {
	const path = join(paths.cache, 'packs', name);

	step(`Downloading ${url}`);

	const response = await fetchWithRetry(url);

	await mkdir(join(paths.cache, 'packs'), { recursive: true });
	await Bun.write(path, response);

	return path;
};

/**
 * A repository's pack: the ender pack, packwiz pack or CurseForge instance or manifest at the head of its default
 * branch, as GitHub zips it, and otherwise the newest release's .mrpack.
 */
const repositoryPack = async repository => {
	const head = await download(
		`https://github.com/${repository}/archive/HEAD.zip`,
		`${repository.replace('/', '-')}.zip`,
	);

	if (follows(await detectPack(head).catch(() => undefined), `gh:${repository}`)) return head;

	const asset = await newestAsset(repository, '.mrpack', (await readConfig()).githubToken);

	if (asset === undefined) {
		throw new Error(
			`${repository} has no ${ENDER_PACK}, pack.toml, ${CURSEFORGE_INSTANCE} or CurseForge ${CURSEFORGE_MANIFEST} at its root, and none of its releases carries a .mrpack`,
		);
	}

	return download(asset.browser_download_url, asset.name);
};

/**
 * A gist's ender pack, read through GitHub's API: a raw link is cached for minutes after an edit, and the API answers
 * with the newest revision. The pack is the gist's ender.pack.json, or its only JSON file.
 */
const gistPack = async id => {
	const { githubToken } = await readConfig();

	step(`Reading gist ${id}`);

	const gist = await fetchJson(`https://api.github.com/gists/${id}`, {
		headers: {
			accept: 'application/vnd.github+json',
			...(githubToken ? { authorization: `Bearer ${githubToken}` } : {}),
		},
	});
	const files = Object.values(gist.files ?? {});
	const json = files.filter(file => file.filename.endsWith('.json'));
	const file = files.find(found => found.filename === ENDER_PACK) ?? (json.length === 1 ? json[0] : undefined);

	if (file === undefined) throw new Error(`Gist ${id} has no ${ENDER_PACK}, nor one JSON file to take for it`);

	const content = file.truncated ? await (await fetchWithRetry(file.raw_url)).text() : file.content;
	const path = join(paths.cache, 'packs', `gist-${id}.json`);

	await mkdir(join(paths.cache, 'packs'), { recursive: true });
	await Bun.write(path, content);

	return path;
};

/** The hashes packwiz records that a file can be checked by here; its CurseForge murmur2 is not one. */
const PACKWIZ_HASHES = new Set(['sha1', 'sha256', 'sha512', 'md5']);

/**
 * A packwiz pack served as files, named by its pack.toml's link, as packwiz-installer reads one: its index, by the
 * pack.toml's link to it and checked by its hash, then every file the index lists, from beside the pack.toml and
 * checked by its own, kept as a zip import reads. A path the index gives that would climb out of the pack is refused.
 */
export const packwizFromLink = async (
	url,
	{ fetchBytes = async address => new Uint8Array(await (await fetchWithRetry(address)).arrayBuffer()) } = {},
) => {
	const base = new URL('.', url);
	const text = bytes => new TextDecoder().decode(bytes);
	const checked = (bytes, format, hash, path) => {
		if (!hash || !PACKWIZ_HASHES.has(format)) return bytes;

		const got = new Bun.CryptoHasher(format).update(bytes).digest('hex');

		if (got !== hash.toLowerCase())
			throw new Error(`${path} is not the file the pack records (${format} ${got}, not ${hash})`);

		return bytes;
	};
	const inside = path => {
		const resolved = new URL(path, base);

		if (!resolved.href.startsWith(base.href) || resolved.origin !== base.origin) {
			throw new Error(`The pack lists ${path}, which is outside it`);
		}

		return resolved;
	};
	const packBytes = await fetchBytes(url);
	const pack = Bun.TOML.parse(text(packBytes));
	const indexPath = pack.index?.file ?? 'index.toml';
	const indexBytes = checked(
		await fetchBytes(inside(indexPath).href),
		pack.index?.['hash-format'],
		pack.index?.hash,
		indexPath,
	);
	const index = Bun.TOML.parse(text(indexBytes));
	const files = [
		{ name: 'pack.toml', bytes: packBytes },
		{ name: indexPath, bytes: indexBytes },
	];

	step(`Reading the packwiz pack at ${url}: ${(index.files ?? []).length} files`);

	for (const file of index.files ?? []) {
		const target = inside(file.file);
		const name = decodeURIComponent(target.href.slice(base.href.length));
		const bytes = await fetchBytes(target.href);

		files.push({ name, bytes: checked(bytes, file['hash-format'] ?? index['hash-format'], file.hash, file.file) });
	}

	const path = join(paths.cache, 'packs', `packwiz-${new Bun.CryptoHasher('sha1').update(url).digest('hex')}.zip`);

	await mkdir(join(paths.cache, 'packs'), { recursive: true });
	await Bun.write(path, writeZip(files));

	return path;
};

/** A pack named by a gist, a link or a GitHub repository, downloaded where import reads files from. */
export const fetchPack = target => {
	const gist = gistOf(target);
	const repository = target.match(REPOSITORY)?.[1];

	if (gist) return gistPack(gist);
	if (repository) return repositoryPack(repository);
	if (/^https:\/\/\S+\/pack\.toml(\?\S*)?$/.test(target)) return packwizFromLink(target);

	return download(target, basename(new URL(target).pathname) || 'pack.zip');
};

/**
 * An ender pack's specs as the entries `ender add` would make of them, every one or none: a pack whose mods cannot
 * all be placed is refused with each that could not, rather than made into an instance missing them.
 */
export const resolveSpecs = async (specs, config) => {
	const entries = [];
	const failed = [];

	for (const { spec, version, ...offered } of specs) {
		try {
			entries.push({
				...(await refineModSpec(parseModSpec(version ? `${spec}@${version}` : spec), { index: config.index })),
				...offered,
			});
		} catch (error) {
			failed.push(`  ${spec}: ${error.message}`);
		}
	}

	if (failed.length > 0) throw new Error(`The pack names mods that cannot be placed:\n${failed.join('\n')}`);

	return entries;
};

/** The kinds of pack an instance follows on update: those that name what they choose and are read again by link. */
export const FOLLOWED = new Set(['ender', 'packwiz', 'curseforge-instance']);

/**
 * Whether an instance follows a pack of this kind from this source: a kind that is always followed, or a CurseForge
 * manifest kept in a repository, which its maker pushes to as a packwiz pack's is. A CurseForge zip is a snapshot,
 * imported once.
 */
export const follows = (kind, source) => FOLLOWED.has(kind) || (kind === 'curseforge' && REPOSITORY.test(source));

/** The newest loader of a type for a game version, or undefined for one ender keeps no service for. */
const newestLoader = async (type, minecraft) => LOADER_SERVICES[type]?.latestLoader(minecraft);

/**
 * The instance's mods after its pack's newest word: what the pack names now, as it pins it, and the mods added beside
 * it kept. A mod the pack dropped goes; one added beside the pack that the pack now names becomes the pack's. A new
 * game version or loader in the pack moves the instance to it. Files the pack carries beside its list are laid down
 * on import alone, so a setting changed in game is not undone at every update.
 */
export const refreshFromPack = async (manifest, config) => {
	const local = !isRemote(manifest.pack.source);
	const path = local ? manifest.pack.source : await fetchPack(manifest.pack.source);
	const pack = await readPack(path, { name: manifest.name });

	if (!follows(pack.kind, manifest.pack.source)) {
		throw new Error(
			`${manifest.pack.source} is no longer a pack ender follows (an ender pack, a packwiz pack, or a CurseForge instance or manifest in a repository), but ${pack.kind}`,
		);
	}

	// An ender pack names its mods by spec, resolved here; a packwiz pack's are entries already
	const entries = pack.specs ? await resolveSpecs(pack.specs, config) : pack.manifest.mods;
	const before = new Set(manifest.pack.mods);
	const named = new Map(entries.map(entry => [entryKey(entry), entry]));
	const beside = manifest.mods.filter(entry => !before.has(entryKey(entry)) && !named.has(entryKey(entry)));
	const changes = {
		added: [...named.keys()].filter(key => !before.has(key)),
		dropped: [...before].filter(key => !named.has(key)),
	};
	const { minecraft, loader } = pack.manifest;

	if (minecraft !== manifest.minecraft || loader.type !== manifest.loader?.type) {
		changes.moved = `Minecraft ${minecraft}, ${loader.type}`;
		manifest.minecraft = minecraft;
		manifest.loader = { type: loader.type, version: loader.version ?? (await newestLoader(loader.type, minecraft)) };
		if (manifest.loader.version === undefined) delete manifest.loader.version;
	} else if (loader.version && loader.version !== manifest.loader?.version) {
		// A pack that pins its loader moves every player to the version it names
		changes.moved = `${loader.type} ${loader.version}`;
		manifest.loader = { ...manifest.loader, version: loader.version };
	}

	// The memory a pack asks for follows it, while this instance's is still the pack's and not a player's own
	const about = pack.about ?? {};

	if (about.memory && (manifest.memory === undefined || manifest.memory.max === manifest.pack.memory)) {
		manifest.memory = { min: manifest.memory?.min ?? config.memory?.min ?? 512, max: about.memory };
	}

	// An optional entry the pack turns on by default is turned on when it is new; one already known keeps its choice
	const known = new Set([
		...before,
		...['resourcepacks', 'shaderpacks'].flatMap(kind => (manifest[kind] ?? []).map(entryKey)),
	]);
	const offered = { ...pack.manifest, mods: [...entries, ...beside] };
	const chosen = new Set(manifest.chosen ?? []);

	for (const kind of ['mods', 'resourcepacks', 'shaderpacks']) {
		offered[kind] = (offered[kind] ?? []).map(({ chosen: on, ...entry }) => {
			if (on && !known.has(entryKey(entry))) chosen.add(entryKey(entry));

			return entry;
		});
	}

	manifest.mods = offered.mods;
	manifest.resourcepacks = offered.resourcepacks;
	manifest.shaderpacks = offered.shaderpacks;
	if (chosen.size > 0) manifest.chosen = [...chosen];
	if ((pack.overridePrefixes ?? []).length > 0 && manifest.gameDir) {
		const lock = await instances.readLock(manifest.name);
		const files = await updateOverrides(path, pack, manifest.gameDir, lock.overrides);

		await instances.writeLock(manifest.name, { ...lock, overrides: files.record });

		// A jar the pack bundles that arrived now is matched by its hash, as on import, so it is declared and updated
		if (files.written.some(inner => /^mods\/[^/]+\.jar$/.test(inner))) {
			const { entries: identified } = await identifyMods(instances.modsDir(manifest));
			const declared = new Set(manifest.mods.map(entryKey));

			manifest.mods.push(...identified.filter(entry => !declared.has(entryKey(entry))));
		}
		if (files.written.length > 0 || files.kept.length > 0) changes.files = { written: files.written, kept: files.kept };
	}

	const servers = await placeServers(manifest.gameDir, pack.servers ?? [], { before: manifest.pack.servers ?? [] });

	if (servers.added.length > 0 || servers.removed.length > 0) changes.servers = servers;

	const { version: _version, author: _author, memory: _memory, servers: _servers, ...followed } = manifest.pack;

	manifest.pack = {
		...followed,
		mods: [...named.keys()],
		...Object.fromEntries(Object.entries(about).filter(([, value]) => value !== undefined)),
		...(pack.servers?.length > 0 ? { servers: pack.servers.map(server => server.address) } : {}),
	};

	await instances.write(manifest);

	return changes;
};
