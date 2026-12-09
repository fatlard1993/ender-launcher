import { listEntries, readEntry, zipEntries } from '../archive';

const text = async (jar, name) => (await readEntry(jar, name))?.toString('utf8');

const CONTROL = { '\n': '\\n', '\r': '\\r', '\t': '\\t' };

/**
 * Parse mod metadata as JSON, and failing that, again with line breaks and tabs inside strings
 * escaped: published jars carry multi-line descriptions written raw, and the loaders read them.
 */
export const parseLeniently = source => {
	try {
		return JSON.parse(source);
	} catch (error) {
		let inString = false;
		let escaped = false;
		let repaired = '';

		for (const character of source) {
			if (inString && !escaped && CONTROL[character]) {
				repaired += CONTROL[character];

				continue;
			}

			if (character === '"' && !escaped) inString = !inString;

			escaped = character === '\\' && !escaped;
			repaired += character;
		}

		try {
			return JSON.parse(repaired);
		} catch {
			throw error;
		}
	}
};

/** A line of a jar manifest, which wraps long values onto lines that begin with a space. */
const manifestValue = (manifest, key) => {
	const unwrapped = manifest.replaceAll(/\r?\n /g, '');

	return unwrapped.match(new RegExp(`^${key}: *(.*)$`, 'm'))?.[1]?.trim();
};

/** A range as the loader writes it, any of several joined as Fabric joins them; `*` for every version. */
const rangeOf = versions => [versions].flat().filter(Boolean).join(' || ') || '*';

/**
 * The mods a mod names besides those it needs: ones it works with (suggests), ones the loader refuses to run beside
 * it (breaks), and ones it warns about (conflicts), each listed only when it names any. A break or conflict holds for
 * the versions in its range alone, kept by id beside it: `"breaks": {"pandorical": "<15.0.0"}` is no clash with
 * Pandorical 15. Each of breaks and conflicts is given as [id, range] pairs.
 */
const relations = ({ suggests = [], breaks = [], conflicts = [] }) => ({
	...(suggests.length > 0 ? { suggests: [...new Set(suggests)] } : {}),
	...(breaks.length > 0
		? { breaks: [...new Set(breaks.map(([id]) => id))], breaksVersions: Object.fromEntries(breaks) }
		: {}),
	...(conflicts.length > 0
		? { conflicts: [...new Set(conflicts.map(([id]) => id))], conflictsVersions: Object.fromEntries(conflicts) }
		: {}),
});

const ranged = declared => Object.entries(declared ?? {}).map(([id, versions]) => [id, rangeOf(versions)]);

/**
 * The versions a mod needs of what it requires, by id, listed only where it narrows them: `{"pandorical": ">=15.36.0"}`
 * is a jar the loader refuses to start beside Pandorical 15.35.
 */
const needs = required => {
	const narrowed = required.filter(([, range]) => range !== '*');

	return narrowed.length > 0 ? { dependsVersions: Object.fromEntries(narrowed) } : {};
};

const fabric = (json, loader = 'fabric', bundled = {}) => ({
	loader,
	id: json.id,
	version: json.version,
	name: json.name,
	description: json.description,
	minecraft: [json.depends?.minecraft].flat().filter(Boolean).join(' || ') || undefined,
	environment: environmentOf(json.environment),
	depends: Object.keys(json.depends ?? {}),
	...needs(ranged(json.depends)),
	provides: [...(json.provides ?? []), ...Object.keys(bundled)],
	...(Object.keys(bundled).length > 0 ? { bundled } : {}),
	...relations({
		suggests: [...Object.keys(json.recommends ?? {}), ...Object.keys(json.suggests ?? {})],
		breaks: ranged(json.breaks),
		conflicts: ranged(json.conflicts),
	}),
});

const quilt = (json, bundled = {}) => {
	const loader = json.quilt_loader ?? {};
	const listed = dependencies =>
		(dependencies ?? []).map(dependency => (typeof dependency === 'string' ? { id: dependency } : dependency));
	const depends = listed(loader.depends);

	return {
		loader: 'quilt',
		id: loader.id,
		version: loader.version,
		name: loader.metadata?.name,
		description: loader.metadata?.description,
		minecraft:
			[depends.find(dependency => dependency.id === 'minecraft')?.versions].flat().filter(Boolean).join(' || ') ||
			undefined,
		environment: environmentOf(json.minecraft?.environment),
		depends: depends.filter(dependency => !dependency.optional).map(dependency => dependency.id),
		...needs(
			depends
				.filter(dependency => !dependency.optional)
				.map(dependency => [dependency.id, rangeOf(dependency.versions)]),
		),
		provides: [...(loader.provides ?? []).map(provided => provided.id ?? provided), ...Object.keys(bundled)],
		...(Object.keys(bundled).length > 0 ? { bundled } : {}),
		...relations({
			suggests: depends.filter(dependency => dependency.optional).map(dependency => dependency.id),
			breaks: listed(loader.breaks).map(dependency => [dependency.id, rangeOf(dependency.versions)]),
		}),
	};
};

const NESTED_LIMIT = 64 * 1024 * 1024;

/**
 * The mods Fabric and Quilt load from inside this jar, each id with its own version. Fabric API is one release jar
 * holding dozens of modules, and other mods depend on those modules by their own ids and versions.
 */
const bundledMods = files => {
	const found = [];

	for (const [name, file] of files) {
		if (!name.startsWith('META-INF/jars/') || !name.endsWith('.jar')) continue;

		try {
			for (const entry of zipEntries(file.read())) {
				if (entry.name === 'fabric.mod.json') {
					const { id, version } = parseLeniently(entry.read(NESTED_LIMIT).toString('utf8'));

					found.push([id, version]);
				}

				if (entry.name === 'quilt.mod.json') {
					const { id, version } = parseLeniently(entry.read(NESTED_LIMIT).toString('utf8')).quilt_loader ?? {};

					found.push([id, version]);
				}
			}
		} catch {
			// A nested jar that cannot be read provides nothing that can be named; the scan reports it as unreadable.
		}
	}

	return Object.fromEntries(found.filter(([id]) => id).map(([id, version]) => [id, version ?? null]));
};

/** NeoForge names a dependency's kind; Forge before it said only whether one was mandatory. */
const kindOf = dependency =>
	dependency.type?.toLowerCase() ?? (dependency.mandatory === false ? 'optional' : 'required');

/**
 * The side a mod runs on, as `*`, `client` or `server`: jars write it in any case, some as Quilt's `dedicated_server`,
 * and one left as an unfilled placeholder or empty says nothing, which is both sides.
 */
export const environmentOf = declared => {
	const side = typeof declared === 'string' ? declared.trim().toLowerCase() : '';

	if (side === 'client') return 'client';
	if (side === 'server' || side === 'dedicated_server') return 'server';

	return '*';
};

/**
 * Forge and NeoForge describe their mods in TOML, one jar sometimes carrying several. A version of
 * `${file.jarVersion}` is filled from the jar manifest at load time, so it is filled from there here.
 */
const toml = (source, loader, manifest) => {
	const parsed = Bun.TOML.parse(source);

	return (parsed.mods ?? []).map(mod => {
		// An entry naming no mod is a slip in the file that Forge skips too; kept, it would read as a mod named null
		const dependencies = [parsed.dependencies?.[mod.modId] ?? []]
			.flat()
			.filter(dependency => typeof dependency?.modId === 'string' && dependency.modId !== '');
		const minecraft = dependencies.find(dependency => dependency.modId === 'minecraft');
		const version =
			mod.version === '${file.jarVersion}'
				? (manifestValue(manifest ?? '', 'Implementation-Version') ?? mod.version)
				: mod.version;

		return {
			loader,
			id: mod.modId,
			version,
			name: mod.displayName,
			description: mod.description?.trim(),
			minecraft: minecraft?.versionRange,
			environment: minecraft?.side?.toLowerCase() === 'client' ? 'client' : '*',
			depends: dependencies.filter(dependency => kindOf(dependency) === 'required').map(dependency => dependency.modId),
			...needs(
				dependencies
					.filter(dependency => kindOf(dependency) === 'required')
					.map(dependency => [dependency.modId, rangeOf(dependency.versionRange)]),
			),
			...relations({
				suggests: dependencies
					.filter(dependency => kindOf(dependency) === 'optional')
					.map(dependency => dependency.modId),
				breaks: dependencies
					.filter(dependency => kindOf(dependency) === 'incompatible')
					.map(dependency => [dependency.modId, rangeOf(dependency.versionRange)]),
				conflicts: dependencies
					.filter(dependency => kindOf(dependency) === 'discouraged')
					.map(dependency => [dependency.modId, rangeOf(dependency.versionRange)]),
			}),
		};
	});
};

/**
 * The mods a built jar says it holds. Read from the jar rather than the source tree, because only the
 * build has filled in the version and the game versions it supports.
 */
export const readMods = async jar => modsOf(Buffer.from(await Bun.file(jar).arrayBuffer()));

/** The mods a jar's bytes say it holds, for a jar read over the network rather than from disk. */
export const modsOf = bytes => {
	const files = new Map();

	for (const entry of zipEntries(bytes)) {
		if (!files.has(entry.name)) files.set(entry.name, entry);
	}

	const read = name => files.get(name).read().toString('utf8');
	const manifest = files.has('META-INF/MANIFEST.MF') ? read('META-INF/MANIFEST.MF') : undefined;
	const bundled = bundledMods(files);
	const mods = [];

	if (files.has('fabric.mod.json')) mods.push(fabric(parseLeniently(read('fabric.mod.json')), 'fabric', bundled));
	if (files.has('quilt.mod.json')) mods.push(quilt(parseLeniently(read('quilt.mod.json')), bundled));
	if (files.has('META-INF/neoforge.mods.toml'))
		mods.push(...toml(read('META-INF/neoforge.mods.toml'), 'neoforge', manifest));
	if (files.has('META-INF/mods.toml')) mods.push(...toml(read('META-INF/mods.toml'), 'forge', manifest));

	return mods;
};

/** A source file's `${key}` placeholders, filled from gradle.properties as its build fills them: `version` is the mod's. */
const expand = (text, properties) =>
	text.replaceAll(
		/\$\{(\w+)\}/g,
		(whole, key) => (key === 'version' ? (properties.mod_version ?? properties.version) : properties[key]) ?? whole,
	);

/**
 * The mods a source tree's metadata says it holds, given each file's text by loader, with its placeholders filled from
 * gradle.properties. A game range a placeholder left unfilled is the game version the project builds against.
 */
export const readSourceMods = ({ fabric: fabricJson, quilt: quiltJson, neoforge, forge }, properties = {}) => {
	const filled = text => text && expand(text, properties);
	const mods = [
		...(fabricJson ? [fabric(parseLeniently(filled(fabricJson)))] : []),
		...(quiltJson ? [quilt(parseLeniently(filled(quiltJson)))] : []),
		...(neoforge ? toml(filled(neoforge), 'neoforge') : []),
		...(forge ? toml(filled(forge), 'forge') : []),
	];

	return mods.map(mod => (mod.minecraft?.includes('${') ? { ...mod, minecraft: properties.minecraft_version } : mod));
};

/** Larger than an icon has reason to be; a jar declaring one past it is shown without. */
export const ICON_LIMIT = 256 * 1024;

/** The image formats a page shows, by their first bytes. SVG is left out: it is a document, and can carry script. */
const IMAGE_TYPES = {
	png: bytes => bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
	jpg: bytes => bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])),
	gif: bytes => bytes.subarray(0, 4).toString('latin1') === 'GIF8',
	webp: bytes =>
		bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP',
};

/** Fabric and Quilt give one icon or several by width; the smallest at least 64 wide reads well in a list. */
const iconBySize = icon => {
	if (typeof icon === 'string') return [icon];
	if (icon === null || typeof icon !== 'object') return [];

	const sizes = Object.keys(icon)
		.map(Number)
		.filter(Number.isFinite)
		.sort((a, b) => a - b);
	const chosen = sizes.find(size => size >= 64) ?? sizes.at(-1);

	return chosen === undefined ? [] : [icon[chosen]];
};

const declaredIcons = async (jar, entries) => {
	const paths = [];

	if (entries.has('fabric.mod.json'))
		paths.push(...iconBySize(parseLeniently(await text(jar, 'fabric.mod.json')).icon));
	if (entries.has('quilt.mod.json'))
		paths.push(...iconBySize(parseLeniently(await text(jar, 'quilt.mod.json')).quilt_loader?.metadata?.icon));

	for (const name of ['META-INF/neoforge.mods.toml', 'META-INF/mods.toml']) {
		if (!entries.has(name)) continue;

		const parsed = Bun.TOML.parse(await text(jar, name));

		paths.push(...(parsed.mods ?? []).map(mod => mod.logoFile), parsed.logoFile);
	}

	return paths.filter(path => typeof path === 'string').map(path => path.replace(/^\.?\/+/, ''));
};

/** The picture a jar declares for its mod, when it is an image a page can show: its format and bytes. */
export const readIcon = async jar => {
	const entries = new Set(await listEntries(jar));

	for (const path of await declaredIcons(jar, entries)) {
		if (!entries.has(path)) continue;

		let bytes;

		try {
			bytes = await readEntry(jar, path, ICON_LIMIT);
		} catch {
			continue;
		}

		const type = Object.keys(IMAGE_TYPES).find(name => IMAGE_TYPES[name](bytes));

		if (type) return { type, bytes };
	}
};

const webLink = value => {
	try {
		const url = new URL(value);

		return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : undefined;
	} catch {
		return undefined;
	}
};

/** A metadata object's string values that are web addresses, each with the key it was given under. */
const linksIn = object =>
	Object.entries(object ?? {})
		.map(([name, value]) => ({ name, url: typeof value === 'string' ? webLink(value) : undefined }))
		.filter(({ url }) => url !== undefined);

/**
 * The web links a jar's mods give: Fabric's and Quilt's contact entries, and the links Mod Menu shows on a mod's page,
 * which mods declare under custom.modmenu.links (Quilt's at the top as modmenu.links). Each keeps its key, which says
 * what it is for: sources, discord, modmenu.kofi.
 */
export const readLinks = async jar => {
	const entries = new Set(await listEntries(jar));
	const links = [];

	if (entries.has('fabric.mod.json')) {
		const json = parseLeniently(await text(jar, 'fabric.mod.json'));

		links.push(...linksIn(json.contact), ...linksIn(json.custom?.modmenu?.links));
	}

	if (entries.has('quilt.mod.json')) {
		const json = parseLeniently(await text(jar, 'quilt.mod.json'));

		links.push(...linksIn(json.quilt_loader?.metadata?.contact), ...linksIn(json.modmenu?.links));
	}

	const seen = new Set();

	return links.filter(({ url }) => !seen.has(url) && seen.add(url));
};

/** The kinds of thing a language file names, by the first part of its keys; the old `.lang` files said `tile`. */
const NAMED = {
	block: 'block',
	tile: 'block',
	item: 'item',
	entity: 'entity',
	enchantment: 'enchantment',
	biome: 'biome',
	effect: 'effect',
	itemGroup: 'group',
};

/** The data a jar can ship, by the folder under `data/<namespace>/` it is kept in, singular or plural. */
const SHIPPED = {
	worldgen: 'worldgen',
	structure: 'structure',
	structures: 'structure',
	recipe: 'recipe',
	recipes: 'recipe',
	loot_table: 'loot_table',
	loot_tables: 'loot_table',
	advancement: 'advancement',
	advancements: 'advancement',
	dimension: 'dimension',
	dimension_type: 'dimension',
	enchantment: 'enchantment',
};

const NAMES_KEPT = 100;

const LANG = /^assets\/([^/]+)\/lang\/en_us\.(json|lang)$/i;

const langPairs = (source, format) => {
	if (format.toLowerCase() === 'json') return Object.entries(parseLeniently(source));

	return source
		.split(/\r?\n/)
		.map(line => line.match(/^([^#=][^=]*)=(.*)$/))
		.filter(Boolean)
		.map(([, key, value]) => [key.trim(), value.trim()]);
};

/**
 * What a jar adds to the game, as its own English language file and data folders tell it: the names of its blocks,
 * items, entities, enchantments, biomes, effects and creative tabs, the kinds of data it ships, and whether it
 * carries shaders. Vanilla's namespace is left out, which a jar uses only to change the game's own.
 */
export const readContent = async jar => {
	const entries = await listEntries(jar);
	const names = {};
	const data = new Set();
	let shaders = false;

	for (const entry of entries) {
		const [top, namespace, folder] = entry.split('/');

		if (namespace === 'minecraft') continue;
		if (top === 'data' && SHIPPED[folder]) data.add(SHIPPED[folder]);
		if (top === 'assets' && folder === 'shaders') shaders = true;

		const lang = entry.match(LANG);

		if (!lang || lang[1] === 'minecraft') continue;

		let pairs;

		try {
			pairs = langPairs(await text(jar, entry), lang[2]);
		} catch {
			continue;
		}

		for (const [key, value] of pairs) {
			const kind = NAMED[key.split('.')[0]];

			if (kind === undefined || typeof value !== 'string' || value.trim() === '') continue;
			if (kind !== 'group' && key.split('.').length !== 3 && !key.endsWith('.name')) continue;

			const kept = (names[kind] ??= []);

			if (kept.length < NAMES_KEPT && !kept.includes(value.trim())) kept.push(value.trim());
		}
	}

	for (const kind of Object.keys(names)) names[kind].sort();

	return { names, data: [...data].sort(), shaders };
};
