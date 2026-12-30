import { mkdir, rm } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';

import { readConfig } from '../config';
import { fetchJson, fetchWithRetry } from '../download';
import * as instances from '../instance';
import { ENDER_PACK } from '../instance/enderPack';
import { identifyMods } from '../instance/import';
import { ownOf, playedAs, withOwn } from '../instance/own';
import { CURSEFORGE_INSTANCE } from '../instance/curseforgeInstance';
import { CURSEFORGE_MANIFEST } from '../instance/curseforgeManifest';
import { detectPack, layReadme, readPack, readmeBeside, updateOverrides } from '../instance/pack';
import { placeServers } from '../instance/servers';
import { LOADER_SERVICES } from '../meta/resolve';
import { entryKey } from '../mods';
import { newestAsset, token } from '../mods/github';
import { step } from '../out';
import { paths } from '../paths';
import { writeZip } from '../zipWriter';
import { REPOSITORY, gistOf } from '../packSpec';
import { changesBetween } from '../instance/packChanges';
import { parseModSpec, refineModSpec } from './context';

export { REPOSITORY, gistOf };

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
const repositoryPack = async (repository, revision) => {
	const head = await download(
		`https://github.com/${repository}/archive/${revision ?? 'HEAD'}.zip`,
		`${repository.replace('/', '-')}${revision ? `-${revision}` : ''}.zip`,
	);

	if (follows(await detectPack(head).catch(() => undefined), `gh:${repository}`)) return head;
	if (revision) throw new Error(`${repository} at ${revision.slice(0, 7)} has no pack at its root that ender follows`);

	const asset = await newestAsset(repository, '.mrpack', (await readConfig()).githubToken);

	if (asset === undefined) {
		throw new Error(
			`${repository} has no ${ENDER_PACK}, pack.toml, ${CURSEFORGE_INSTANCE} or CurseForge ${CURSEFORGE_MANIFEST} at its root, and none of its releases carries a .mrpack`,
		);
	}

	return download(asset.browser_download_url, asset.name);
};

/** A gist as GitHub's API answers it, at its newest revision or the one named. */
const readGist = async (id, revision) => {
	const githubToken = await token((await readConfig()).githubToken);

	return fetchJson(`https://api.github.com/gists/${id}${revision ? `/${revision}` : ''}`, {
		headers: {
			accept: 'application/vnd.github+json',
			...(githubToken ? { authorization: `Bearer ${githubToken}` } : {}),
		},
	});
};

/** The gist's ender pack file: its ender.pack.json, or its only JSON file. */
const packFileOf = (gist, id) => {
	const files = Object.values(gist.files ?? {});
	const json = files.filter(file => file.filename.endsWith('.json'));
	const file = files.find(found => found.filename === ENDER_PACK) ?? (json.length === 1 ? json[0] : undefined);

	if (file === undefined) throw new Error(`Gist ${id} has no ${ENDER_PACK}, nor one JSON file to take for it`);

	return file;
};

/**
 * A gist's ender pack, read through GitHub's API: a raw link is cached for minutes after an edit, and the API answers
 * with the newest revision, or the revision an instance holds.
 */
const gistPack = async (id, revision) => {
	step(`Reading gist ${id}${revision ? ` at ${revision.slice(0, 7)}` : ''}`);

	const gist = await readGist(id, revision);
	const file = packFileOf(gist, id);
	const textOf = async found => (found.truncated ? await (await fetchWithRetry(found.raw_url)).text() : found.content);
	const path = join(paths.cache, 'packs', `gist-${id}${revision ? `-${revision}` : ''}.json`);
	const readme = Object.values(gist.files ?? {}).find(found => found.filename === 'README.md');

	await mkdir(join(paths.cache, 'packs'), { recursive: true });
	await Bun.write(path, await textOf(file));

	if (readme) await Bun.write(readmeBeside(path), await textOf(readme));
	else await rm(readmeBeside(path), { force: true });

	return path;
};

/** How many of a gist's revisions are listed to choose from, newest first. */
export const REVISIONS_LISTED = 30;

/** What each kind of pack file says it plays on, read from its text: game version, the pack's own version, mods. */
/** An ender pack's mod as a version's list names it: its spec, and the version it pins, if any. */
const enderNamed = mod => {
	const spec = typeof mod === 'string' ? mod : mod?.spec;

	if (typeof spec !== 'string') return undefined;

	const trimmed = spec.trim();
	const at = trimmed.lastIndexOf('@');
	const [named, pinned] = at > 0 ? [trimmed.slice(0, at), trimmed.slice(at + 1)] : [trimmed, undefined];

	return [named, typeof mod?.version === 'string' ? mod.version : pinned];
};

/**
 * Each version with what it changed from the one before it, where both name their mods, as an ender pack or a
 * CurseForge pack does; a packwiz pack.toml keeps its mods in another file, so it says no change.
 */
const withChanges = versions =>
	versions.map(({ named, ...version }, at) => {
		const older = versions[at + 1]?.named;

		return named && older ? { ...version, changes: changesBetween(older, named) } : version;
	});

const PACK_FILES = [
	[
		ENDER_PACK,
		text => {
			const pack = JSON.parse(text);

			return {
				version: pack.version,
				minecraft: pack.minecraft,
				loader: pack.loader,
				mods: Array.isArray(pack.mods) ? pack.mods.length : undefined,
				named: Array.isArray(pack.mods) ? pack.mods.map(enderNamed).filter(Boolean) : undefined,
			};
		},
	],
	[
		'pack.toml',
		text => {
			const pack = Bun.TOML.parse(text);

			return { version: pack.version, minecraft: pack.versions?.minecraft };
		},
	],
	[
		CURSEFORGE_MANIFEST,
		text => {
			const pack = JSON.parse(text);

			return {
				version: pack.version,
				minecraft: pack.minecraft?.version,
				mods: Array.isArray(pack.files) ? pack.files.length : undefined,
				named: Array.isArray(pack.files)
					? pack.files.map(file => [`curseforge:${file.projectID}`, String(file.fileID)])
					: undefined,
			};
		},
	],
	[
		CURSEFORGE_INSTANCE,
		text => {
			const pack = JSON.parse(text);

			return {
				minecraft: pack.gameVersion,
				mods: Array.isArray(pack.installedAddons) ? pack.installedAddons.length : undefined,
				named: Array.isArray(pack.installedAddons)
					? pack.installedAddons.map(addon => [
							`curseforge:${addon.addonID}`,
							addon.installedFile?.id === undefined ? undefined : String(addon.installedFile.id),
						])
					: undefined,
			};
		},
	],
];

const readText = async url => (await fetchWithRetry(url)).text();

/**
 * Each version of a pack with what it plays on, read from the pack file's raw link at that version, which never
 * changes once written, so each is kept and read once.
 */
const describeVersions = async (versions, { urlOf, parse, text, cache }) => {
	await mkdir(cache, { recursive: true });

	return withChanges(
		await Promise.all(
			versions.map(async ({ revision, at }) => {
				const kept = Bun.file(join(cache, `${revision}.txt`));

				try {
					const known = await kept.exists();
					const content = known ? await kept.text() : await text(urlOf(revision));
					const { version, ...plays } = parse(content);

					if (typeof plays.minecraft !== 'string') throw new Error('names no Minecraft version');
					if (!known) await Bun.write(kept, content);

					return {
						revision,
						at,
						...(typeof version === 'string' ? { version } : {}),
						...Object.fromEntries(Object.entries(plays).filter(([, value]) => value !== undefined)),
					};
				} catch {
					return { revision, at, unreadable: true };
				}
			}),
		),
	);
};

/** A gist pack's revisions, newest first, each with what it plays on; GitHub lists the revisions with the gist. */
export const gistRevisions = async (
	id,
	{ ask = readGist, text = readText, cache = join(paths.cache, 'packs', 'revisions', id) } = {},
) => {
	const gist = await ask(id);
	const { filename } = packFileOf(gist, id);
	const [, parse] = PACK_FILES[0];

	return describeVersions(
		(gist.history ?? []).slice(0, REVISIONS_LISTED).map(({ version, committed_at: at }) => ({ revision: version, at })),
		{
			urlOf: revision => `https://gist.githubusercontent.com/${gist.owner?.login}/${id}/raw/${revision}/${filename}`,
			parse,
			text,
			cache,
		},
	);
};

/** GitHub's API for a repository, with the token the config keeps, if any. */
const askGitHub = async url => {
	const { githubToken } = await readConfig();

	return fetchJson(url, {
		headers: {
			accept: 'application/vnd.github+json',
			...(githubToken ? { authorization: `Bearer ${githubToken}` } : {}),
		},
	});
};

/**
 * A repository pack's versions, newest first: the commits on its default branch that changed its pack file, each with
 * what it plays on. A packwiz pack.toml records its index's hash, so it changes with every mod the pack does.
 */
export const repositoryRevisions = async (
	repository,
	{
		ask = askGitHub,
		text = readText,
		cache = join(paths.cache, 'packs', 'revisions', repository.replace('/', '-')),
	} = {},
) => {
	const raw = (revision, file) => `https://raw.githubusercontent.com/${repository}/${revision}/${file}`;
	let found;

	for (const [file, parse] of PACK_FILES) {
		found = await text(raw('HEAD', file)).then(
			() => ({ file, parse }),
			() => undefined,
		);
		if (found) break;
	}

	if (found === undefined) {
		throw new Error(
			`${repository} has no pack file at the root of its default branch; a pack it releases as a .mrpack keeps no versions ender can hold`,
		);
	}

	const commits = await ask(
		`https://api.github.com/repos/${repository}/commits?path=${encodeURIComponent(found.file)}&per_page=${REVISIONS_LISTED}`,
	);

	return describeVersions(
		commits.map(commit => ({ revision: commit.sha, at: commit.commit?.committer?.date })),
		{ urlOf: revision => raw(revision, found.file), parse: found.parse, text, cache },
	);
};

/** The versions of the pack at a source, newest first, or undefined for a source that keeps none. */
export const packRevisions = source => {
	const gist = gistOf(source);
	const repository = source.match(REPOSITORY)?.[1];

	if (gist) return gistRevisions(gist);
	if (repository) return repositoryRevisions(repository);

	return undefined;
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
export const fetchPack = (target, { revision } = {}) => {
	const gist = gistOf(target);
	const repository = target.match(REPOSITORY)?.[1];

	if (gist) return gistPack(gist, revision);
	if (repository) return repositoryPack(repository, revision);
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

/** A pack that could not be fetched, as when its host is down or refuses: nothing of the instance has changed yet. */
export class PackUnread extends Error {
	constructor(source, cause) {
		super(cause.message, { cause });
		this.source = source;
	}
}

/**
 * The instance's mods after its pack's newest word: what the pack names now, as it pins it, and the mods added beside
 * it kept. A mod the pack dropped goes; one added beside the pack that the pack now names becomes the pack's. A new
 * game version or loader in the pack moves the instance to it. Files the pack carries beside its list are laid down
 * on import alone, so a setting changed in game is not undone at every update.
 */
export const refreshFromPack = async (manifest, config, { dry = false } = {}) => {
	const local = !isRemote(manifest.pack.source);
	const path = local
		? manifest.pack.source
		: await fetchPack(manifest.pack.source, { revision: manifest.pack.revision }).catch(error => {
				throw new PackUnread(manifest.pack.source, error);
			});
	const pack = await readPack(path, { name: manifest.name });

	if (!follows(pack.kind, manifest.pack.source)) {
		throw new Error(
			`${manifest.pack.source} is no longer a pack ender follows (an ender pack, a packwiz pack, or a CurseForge instance or manifest in a repository), but ${pack.kind}`,
		);
	}

	// An ender pack names its mods by spec, resolved here; a packwiz pack's are entries already
	const entries = pack.specs ? await resolveSpecs(pack.specs, config) : pack.manifest.mods;
	const own = playedAs(entries, ownOf(manifest.pack));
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
	const offered = { ...pack.manifest, mods: [...own.played, ...beside] };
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
	if (!dry && (pack.overridePrefixes ?? []).length > 0 && manifest.gameDir) {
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

	const readme =
		!dry && manifest.gameDir ? await layReadme(path, manifest.gameDir, { laid: manifest.pack.readme }) : undefined;

	if (readme?.changed) {
		changes.files ??= { written: [], kept: [] };
		changes.files.written.push('README.md');
	}

	const servers = dry
		? undefined
		: await placeServers(manifest.gameDir, pack.servers ?? [], { before: manifest.pack.servers ?? [] });

	if (servers?.added.length > 0 || servers?.removed.length > 0) changes.servers = servers;

	const {
		version: _version,
		author: _author,
		memory: _memory,
		servers: _servers,
		readme: _readme,
		...followed
	} = manifest.pack;

	if (own.letGo.length > 0) changes.letGo = own.letGo;

	manifest.pack = withOwn(
		{
			...followed,
			mods: [...named.keys()],
			...Object.fromEntries(Object.entries(about).filter(([, value]) => value !== undefined)),
			...(pack.servers?.length > 0 ? { servers: pack.servers.map(server => server.address) } : {}),
			...(readme?.laid ? { readme: true } : {}),
		},
		own.own,
	);

	if (!dry) await instances.write(manifest);

	return changes;
};
