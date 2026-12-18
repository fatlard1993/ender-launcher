import { mkdir, rm } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, normalize, relative } from 'node:path';

import { extractArchive, listEntries, readEntry, readEntryJson } from '../archive';
import { refuseLinks } from '../gameFolder';
import { kindOfPath } from '../mods/assets';
import { versionsByHash } from '../mods/modrinth';
import { sayIfNewer } from '../format';
import { detail, plural, step, warn } from '../out';
import { CURSEFORGE_INSTANCE, curseforgeInstance } from './curseforgeInstance';
import { CURSEFORGE_MANIFEST, curseforgeManifest, isCurseforgeManifest } from './curseforgeManifest';
import { ENDER_PACK, GAME_FILES, PACK_FORMAT, parseEnderPack } from './enderPack';
import { packwizMetafiles, packwizMod, packwizPack } from './packwiz';

const MRPACK_INDEX = 'modrinth.index.json';

/** How a Modrinth index names a loader in its `dependencies`. */
const MODRINTH_LOADERS = {
	'fabric-loader': 'fabric',
	'quilt-loader': 'quilt',
	forge: 'forge',
	neoforge: 'neoforge',
};

const nameFrom = path => basename(path, extname(path));

/** Where an archive keeps a file named this: at its root, or in the one folder a repository's zip unpacks to. */
const atTop = (entries, name) =>
	entries.find(entry => entry === name || (entry.split('/').length === 2 && entry.endsWith(`/${name}`)));

const enderPackIn = entries => atTop(entries, ENDER_PACK);

/**
 * Where an archive keeps a CurseForge manifest: at its root, as CurseForge exports one, or in the one folder a
 * repository's zip unpacks to. One there that is some other file of the name, as a web app's, is not one.
 */
const curseforgeManifestIn = async (path, entries) => {
	const file = atTop(entries, CURSEFORGE_MANIFEST);

	if (file === undefined) return undefined;

	try {
		return isCurseforgeManifest(await readEntryJson(path, file)) ? file : undefined;
	} catch {
		return undefined;
	}
};

/** What kind of thing was handed to `import`, decided by looking inside rather than by extension. */
export const detectPack = async path => {
	if (basename(path) === CURSEFORGE_INSTANCE) return 'curseforge-instance';
	if (path.endsWith('.json')) return 'ender';

	const entries = await listEntries(path);

	if (enderPackIn(entries)) return 'ender';
	if (atTop(entries, 'pack.toml')) return 'packwiz';
	if (atTop(entries, CURSEFORGE_INSTANCE)) return 'curseforge-instance';

	if (entries.includes(MRPACK_INDEX)) return 'mrpack';
	if (await curseforgeManifestIn(path, entries)) return 'curseforge';
	if (entries.some(entry => entry.endsWith('.jar'))) return 'mods';

	throw new Error(`Not a modpack: ${path}`);
};

/** The files a pack is read from, which describe it rather than being carried by it, so are never said left out. */
const PACK_FILES =
	/(^|\/)(ender\.pack\.json|pack\.toml|index\.toml|modrinth\.index\.json|manifest\.json|minecraftinstance\.json)$|\.pw\.toml$/;

const unpackOverrides = async (path, gameDir, prefix, keep, left) => {
	const written = await extractArchive(path, gameDir, {
		prefix,
		keep: inner => {
			const kept = keep ? keep(inner) : true;

			if (!kept && !PACK_FILES.test(inner)) left.push(inner);

			return kept;
		},
	});

	if (written.length > 0) detail('overrides', `${plural(written.length, 'file')} from ${prefix}`);

	return written;
};

/**
 * A pack's files as an instance keeps them, by the folder each names: mods, resource packs and shader packs. A file
 * listed for anywhere else is said and left out, as ender installs nothing it does not manage.
 */
const placed = (files, from) => {
	const kept = { mods: [], resourcepacks: [], shaderpacks: [] };

	for (const { path, entry } of files) {
		const kind = kindOfPath(path) ?? (path.startsWith('mods/') || !path.includes('/') ? 'mods' : undefined);

		if (kind) kept[kind].push(entry);
		else detail('pack', `${from} lists ${path}, which is neither a mod nor a resource or shader pack, and is left out`);
	}

	return Object.fromEntries(Object.entries(kept).filter(([kind, entries]) => kind === 'mods' || entries.length > 0));
};

/**
 * A Modrinth pack states its game version and loader, lists the files it expects to be fetched,
 * and carries everything else as overrides. The listed files are verifiable, so they become mod
 * entries; the overrides are just files, and are laid down as they are.
 */
const fromMrpack = async (path, { name, side = 'client' }) => {
	const index = await readEntryJson(path, MRPACK_INDEX);
	const dependencies = index.dependencies ?? {};
	const loaderKey = Object.keys(MODRINTH_LOADERS).find(key => dependencies[key]);

	const minecraft = dependencies.minecraft;

	if (minecraft === undefined) throw new Error(`${basename(path)} names no Minecraft version`);

	const wanted = (index.files ?? []).filter(file => (file.env?.[side] ?? 'required') !== 'unsupported');
	const optional = file => file.env?.[side] === 'optional';
	const unreachable = wanted.find(file => typeof file.downloads?.[0] !== 'string');

	if (unreachable) throw new Error(`${basename(path)} gives no download for ${unreachable.path}`);

	return {
		manifest: {
			name: name ?? index.name ?? nameFrom(path),
			minecraft,
			loader: loaderKey ? { type: MODRINTH_LOADERS[loaderKey], version: dependencies[loaderKey] } : { type: 'vanilla' },
			...placed(
				wanted.map(file => ({
					path: file.path,
					entry: {
						source: 'url',
						url: file.downloads[0],
						file: basename(file.path),
						checksum: file.hashes?.sha1 ? `sha1:${file.hashes.sha1}` : undefined,
						// Off until a player turns it on, as the pack leaves it to them
						...(optional(file) ? { optional: true } : {}),
					},
				})),
				basename(path),
			),
		},
		summary: index.summary,
		about: { version: index.versionId },
		overridePrefixes: ['overrides/', `${side}-overrides/`],
	};
};

/**
 * A CurseForge pack names its mods by project and file id rather than by url, which is exactly what the curseforge
 * source already resolves. Its overrides folder is beside its manifest, in a repository's zip as in an export.
 */
const fromCurseForge = async (path, { name }) => {
	const file = await curseforgeManifestIn(path, await listEntries(path));
	const manifest = curseforgeManifest((await readEntry(path, file)).toString('utf8'), {
		file: `${basename(path)}!${file}`,
	});
	const optional = manifest.files.filter(entry => entry.optional).length;

	if (optional > 0) {
		detail('curseforge', `${plural(optional, 'optional mod')} kept off until turned on: ender optional lists them`);
	}

	return {
		manifest: {
			name: name ?? manifest.name ?? nameFrom(path),
			minecraft: manifest.minecraft,
			loader: manifest.loader,
			mods: manifest.files.map(entry => ({
				source: 'curseforge',
				id: entry.project,
				version: entry.file,
				...(entry.optional ? { optional: true } : {}),
			})),
		},
		about: { version: manifest.version, author: manifest.author },
		overridePrefixes: [`${file.slice(0, -CURSEFORGE_MANIFEST.length)}${manifest.overrides}/`],
	};
};

/**
 * A bare zip of jars carries no version, no loader and no provenance. It is laid into the mods
 * directory and left unmanaged, because nothing in it says what it is.
 */
const fromModsZip = async (path, { name, minecraft, loader }) => {
	if (minecraft === undefined) {
		throw new Error(`${basename(path)} is a plain zip of jars and names no version. Pass --minecraft.`);
	}

	return {
		manifest: {
			name: name ?? nameFrom(path),
			minecraft,
			loader: loader ?? { type: 'fabric' },
			mods: [],
		},
		// Every jar goes to mods/, wherever it sat in the zip.
		flattenJarsTo: 'mods',
	};
};

const isGameFile = relative =>
	GAME_FILES.some(file => (file.endsWith('/') ? relative.startsWith(file) : relative === file));

/**
 * An ender pack lists the mods it chose by spec, which the caller resolves against the index; what they need is
 * resolved on sync. In a zip, the game's own files beside the pack file are its overrides, and nothing else there.
 */
const fromEnder = async (path, { name }) => {
	const alone = path.endsWith('.json');
	const file = alone ? undefined : enderPackIn(await listEntries(path));
	const source = alone ? await Bun.file(path).text() : (await readEntry(path, file)).toString('utf8');
	const pack = parseEnderPack(source, { file: alone ? basename(path) : `${basename(path)}!${file}` });

	sayIfNewer({ file: basename(path), kind: 'pack', format: pack.format, reads: PACK_FORMAT });

	return {
		manifest: {
			name: name ?? pack.name ?? nameFrom(path),
			minecraft: pack.minecraft,
			loader: { type: pack.loader, ...(pack.loaderVersion ? { version: pack.loaderVersion } : {}) },
			mods: [],
			...(pack.resourcepacks ? { resourcepacks: pack.resourcepacks } : {}),
			...(pack.shaderpacks ? { shaderpacks: pack.shaderpacks } : {}),
		},
		specs: pack.mods,
		summary: pack.summary,
		about: { version: pack.version, author: pack.author, memory: pack.memory },
		servers: pack.servers ?? [],
		overridePrefixes: alone ? [] : [file.slice(0, -ENDER_PACK.length)],
		keepOverride: isGameFile,
	};
};

/**
 * CurseForge mods a pack names by checksum, taken from Modrinth where it has the very same file: CurseForge serves its
 * files only to a client with a key of its own. A lookup that fails leaves them as they were. Answers how many moved.
 */
export const preferModrinth = async (mods, { byHash = versionsByHash } = {}) => {
	const wanted = mods.filter(mod => mod.source === 'curseforge' && mod.checksum?.startsWith('sha1:'));
	let found;

	try {
		found = await byHash(wanted.map(mod => mod.checksum.slice('sha1:'.length)));
	} catch (error) {
		warn(`Modrinth could not be asked for the pack's CurseForge files (${error.message}); they stay CurseForge's`);

		return 0;
	}

	let moved = 0;

	for (const [index, mod] of mods.entries()) {
		const same = mod.source === 'curseforge' && found.get(mod.checksum?.slice('sha1:'.length));

		if (!same) continue;

		const { optional, description, chosen } = mod;

		mods[index] = {
			source: 'modrinth',
			id: same.project,
			version: same.version,
			...(optional ? { optional, ...(description ? { description } : {}), ...(chosen ? { chosen } : {}) } : {}),
		};
		moved++;
	}

	return moved;
};

/**
 * A packwiz pack keeps a file per mod beside its pack.toml, listed by its index: each becomes an entry, a Modrinth or
 * CurseForge one where it names one. As for an ender pack, the game's own files beside it are its overrides.
 */
const fromPackwiz = async (path, { name, side = 'client', byHash }) => {
	const file = atTop(await listEntries(path), 'pack.toml');
	const folder = file.slice(0, -'pack.toml'.length);
	const text = async inside => (await readEntry(path, `${folder}${inside}`))?.toString('utf8');
	const pack = packwizPack(await text('pack.toml'), { file: `${basename(path)}!${file}` });
	const index = await text(pack.index);

	if (index === undefined) throw new Error(`${basename(path)} has no ${pack.index}, which its pack.toml names`);

	const entries = await listEntries(path);
	const bundled = new Set(
		(Bun.TOML.parse(index).files ?? [])
			.filter(file => !file.metafile && /^mods\/[^/]+\.jar$/.test(file.file ?? ''))
			.map(file => file.file),
	);
	const listed = packwizMetafiles(index);
	const metafiles =
		listed.length > 0
			? listed
			: entries
					.filter(entry => entry.startsWith(folder) && entry.endsWith('.pw.toml'))
					.map(entry => entry.slice(folder.length));

	if (listed.length === 0 && metafiles.length > 0)
		detail(
			'index',
			`${pack.index} lists no mods, so every .pw.toml beside it is read, as packwiz refresh would list them`,
		);

	const listedFiles = [];

	for (const metafile of metafiles) {
		const source = await text(metafile);

		if (source === undefined) throw new Error(`${basename(path)} has no ${metafile}, which its index lists`);

		const { entry } = packwizMod(source, { side });

		if (entry) listedFiles.push({ path: metafile, entry });
	}

	const kept = placed(listedFiles, basename(path));
	const mods = kept.mods;
	const optional = listedFiles.filter(({ entry }) => entry.optional).length;

	if (optional > 0) {
		detail('packwiz', `${plural(optional, 'optional mod')} as the pack offers them: ender optional lists them`);
	}

	const moved = await preferModrinth(mods, { byHash });

	return {
		...(moved > 0
			? {
					summary: `${plural(moved, 'CurseForge mod')} ${moved === 1 ? 'comes' : 'come'} from Modrinth instead, the same file by its checksum`,
				}
			: {}),
		about: { version: pack.version, author: pack.author },
		manifest: {
			...kept,
			name: name ?? pack.name ?? nameFrom(path),
			minecraft: pack.minecraft,
			loader: pack.loader,
			mods,
		},
		overridePrefixes: [folder],
		// The jars its index lists in mods/ come too, as packwiz-installer installs them; import matches each by hash
		keepOverride: inner => isGameFile(inner) || bundled.has(inner),
	};
};

/**
 * The CurseForge app's instance file, kept in a repository as a pack: each mod, resource pack and shader pack by its
 * CurseForge project and file, taken from Modrinth where it has the very same file. One the app has turned off is
 * offered, off. As for a packwiz pack, the game's own files beside it are its overrides.
 */
const fromCurseForgeInstance = async (path, { name, byHash }) => {
	const alone = basename(path) === CURSEFORGE_INSTANCE;
	const file = alone ? undefined : atTop(await listEntries(path), CURSEFORGE_INSTANCE);
	const source = alone ? await Bun.file(path).text() : (await readEntry(path, file)).toString('utf8');
	const instance = curseforgeInstance(source, { file: basename(path) });
	const kept = { mods: [], resourcepacks: [], shaderpacks: [] };

	for (const install of instance.installs) {
		kept[install.kind].push({
			source: 'curseforge',
			id: install.project,
			version: install.file,
			...(install.sha1 ? { checksum: `sha1:${install.sha1}` } : {}),
			...(install.optional ? { optional: true } : {}),
		});
	}

	const { leftOut } = instance;

	if (leftOut.length > 0) {
		detail(
			'curseforge',
			`${plural(leftOut.length, 'install')} neither a mod nor a resource or shader pack, left out: ${leftOut.slice(0, 5).join(', ')}${leftOut.length > 5 ? `, and ${leftOut.length - 5} more` : ''}`,
		);
	}

	let moved = 0;

	for (const entries of Object.values(kept)) moved += await preferModrinth(entries, { byHash });

	return {
		...(moved > 0
			? {
					summary: `${plural(moved, 'CurseForge file')} ${moved === 1 ? 'comes' : 'come'} from Modrinth instead, the same file by its checksum`,
				}
			: {}),
		about: { author: instance.author },
		manifest: {
			...Object.fromEntries(Object.entries(kept).filter(([kind, entries]) => kind === 'mods' || entries.length > 0)),
			name: name ?? instance.name ?? nameFrom(path),
			minecraft: instance.minecraft,
			loader: instance.loader,
		},
		overridePrefixes: alone ? [] : [file.slice(0, -CURSEFORGE_INSTANCE.length)],
		keepOverride: isGameFile,
	};
};

const READERS = {
	mrpack: fromMrpack,
	curseforge: fromCurseForge,
	'curseforge-instance': fromCurseForgeInstance,
	mods: fromModsZip,
	ender: fromEnder,
	packwiz: fromPackwiz,
};

export const readPack = async (path, options = {}) => {
	const kind = await detectPack(path);

	step(`Reading ${kind === 'mods' ? 'mods archive' : `${kind} pack`} ${basename(path)}`);

	return { kind, ...(await READERS[kind](path, options)) };
};

const sha256 = bytes => new Bun.CryptoHasher('sha256').update(bytes).digest('hex');

/** The hash of each file a pack laid down, as it is on disk now: what a later update holds a player's copy to. */
export const recordOverrides = async (gameDir, written) =>
	Object.fromEntries(
		await Promise.all(
			written.map(async inner => [inner, sha256(new Uint8Array(await Bun.file(join(gameDir, inner)).arrayBuffer()))]),
		),
	);

/**
 * Bring the files a pack carries beside its list to its newest word, as packwiz's installer does: a file new to the
 * instance is written, and one the pack changed is rewritten while the player's copy is still what the pack laid down.
 * A file the player edited, or removed, is theirs and is kept as they left it. Answers what was written, what was kept
 * for the player, and the record to hold the next update to.
 */
export const updateOverrides = async (path, pack, gameDir, recorded = {}) => {
	const entries = await listEntries(path);
	const record = { ...recorded };
	const written = [];
	const kept = [];
	const left = [];

	for (const prefix of pack.overridePrefixes ?? []) {
		for (const name of entries.filter(entry => entry.startsWith(prefix) && !entry.endsWith('/'))) {
			const inner = name.slice(prefix.length);

			if (inner === '') continue;
			if (pack.keepOverride && !pack.keepOverride(inner)) {
				if (!PACK_FILES.test(inner)) left.push(inner);
				continue;
			}

			const destination = join(gameDir, normalize(inner));
			const below = relative(gameDir, destination);

			if (below === '' || below.startsWith('..') || isAbsolute(below)) {
				throw new Error(`Archive entry escapes its directory: ${name}`);
			}

			await refuseLinks(gameDir, destination);

			const bytes = await readEntry(path, name);
			const offered = sha256(bytes);
			const file = Bun.file(destination);
			const present = await file.exists();
			const current = present ? sha256(new Uint8Array(await file.arrayBuffer())) : undefined;

			if (current === offered) {
				record[inner] = offered;
				continue;
			}

			const untouched = present ? current === recorded[inner] : recorded[inner] === undefined;

			if (!untouched) {
				kept.push(inner);
				continue;
			}

			await mkdir(dirname(destination), { recursive: true });
			await Bun.write(destination, bytes);
			record[inner] = offered;
			written.push(inner);
		}
	}

	return { written, kept, left, record };
};

/**
 * The files a pack carried that ender left out, said by the folder each is in: a repository's own files, a world, or a
 * folder ender does not lay down. Undefined when none were.
 */
export const leftOutLine = left => {
	if (left.length === 0) return undefined;

	const folders = [...new Set(left.map(inner => (inner.includes('/') ? `${inner.split('/')[0]}/` : inner)))].toSorted(
		(a, b) => a.localeCompare(b),
	);

	return `${left.length === 1 ? '1 file' : `${left.length} files`} the pack carries ${left.length === 1 ? 'was' : 'were'} left out, as ender lays down only what the game and its mods read: ${folders.slice(0, 12).join(', ')}${folders.length > 12 ? `, and ${folders.length - 12} more` : ''}`;
};

/** Where the readme of a pack read as a file alone is kept: beside it, as `pack.md` beside `pack.json`. */
export const readmeBeside = path => (path.endsWith('.json') ? `${path.slice(0, -'.json'.length)}.md` : undefined);

/**
 * Lay a pack's readme into the game directory as README.md, at import and at every update: it is the pack's own word,
 * not a setting a player changes, so the pack's newest copy always wins. A pack that no longer has one takes back the
 * README.md it laid. Answers whether the pack has laid one, and whether README.md changed.
 */
export const layReadme = async (path, gameDir, { laid = false } = {}) => {
	const beside = readmeBeside(path);
	const source = beside && Bun.file(beside);
	const destination = join(gameDir, 'README.md');

	await refuseLinks(gameDir, destination);

	if (source && (await source.exists())) {
		const text = await source.text();
		const current = Bun.file(destination);

		if ((await current.exists()) && (await current.text()) === text) return { laid: true, changed: false };

		await mkdir(gameDir, { recursive: true });
		await Bun.write(destination, text);

		return { laid: true, changed: true };
	}

	if (!laid) return { laid: false, changed: false };

	await rm(destination, { force: true });

	return { laid: false, changed: true };
};

/** Lay a pack's own files into the game directory, after the instance has been created. */
export const unpackInto = async (path, pack, gameDir) => {
	await mkdir(gameDir, { recursive: true });

	if (pack.flattenJarsTo) {
		const target = join(gameDir, pack.flattenJarsTo);

		await mkdir(target, { recursive: true });

		const jars = (await listEntries(path)).filter(entry => entry.endsWith('.jar'));

		for (const jar of jars) {
			const name = basename(jar);

			await extractArchive(path, target, { prefix: jar.slice(0, -name.length), keep: inner => inner === name });
		}

		return jars.map(jar => basename(jar));
	}

	const written = [];

	pack.leftOut = [];

	for (const prefix of pack.overridePrefixes ?? [])
		written.push(...(await unpackOverrides(path, gameDir, prefix, pack.keepOverride, pack.leftOut)));

	return written;
};
