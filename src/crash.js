/**
 * Why a game crashed, read from what it left behind: each rule a message Minecraft, its loaders, Mixin or the JVM is
 * known to print, the mods it names, and the ender command that answers it. Pure, so each rule is pinned by a log.
 */
import { specFor } from './mods/spec';

const PLAIN = /§./g;

/** Java's class file version, as UnsupportedClassVersionError names it, is the Java release plus 44. */
const javaOf = classVersion => Number(classVersion) - 44;

const idsIn = text => [...text.matchAll(/\(([a-z][\w.-]*)\)/g)].map(([, id]) => id);

/** Fabric names a dependency it found as 'Name' (id), and one it did not find by its bare id. */
const neededIn = line =>
	/of (?:mod )?'[^']*' \(([\w.-]+)\)|of (?:[\w.-]+:)?([\w.-]+), (?:which|but)/.exec(line)?.slice(1).find(Boolean);

/** A file a loader names, by its name alone, as a lock entry keeps it. */
const fileName = path => path.trim().split(/[\\/]/).at(-1);

/** The loaders a mods folder can hold a jar for, as NeoForge names the one a jar it cannot load is for. */
const WRONG_LOADER =
	/File (\S+?) (?:is an? (Fabric|Quilt|LiteLoader) mod|is for (Minecraft Forge) or an older version of NeoForge|is for an old version of (Minecraft Forge)|is a (Bukkit) or Bukkit-implementor[^\n]*? plugin),? and cannot be loaded/g;

/** The two mods of an incompatibility, the one that declared it first: Fabric's 'Name' (id), NeoForge's 'id'. */
const clashIn = line => {
	const neo = /Mod '([\w.-]+)' is incompatible with '([\w.-]+)'/.exec(line);

	return neo ? neo.slice(1) : idsIn(line);
};

/**
 * Each rule: `id`, the `pattern` it reads (global, so every match counts), the `mods` a match names by mod id, and
 * what to `say`. `fix` names the command, given what the diagnosis knows; a rule without mods blames none.
 */
export const RULES = [
	{
		id: 'missing-dependency',
		pattern: /^.*requires .* which is missing!?$/gm,
		mods: ([line]) => idsIn(line).slice(0, 1),
		say: ([line]) => `A mod needs ${neededIn(line)}, which is not installed`,
		fix: ({ match }) => [`ender add ${neededIn(match[0])}`],
	},
	{
		id: 'wrong-dependency-version',
		pattern: /^.*requires .* but only (?:the |a )?(?:wrong|different) versions? (?:is|are) present.*$/gm,
		mods: ([line]) => [...new Set([...idsIn(line), neededIn(line)])],
		say: () => 'A mod needs another at a version this instance does not have',
		fix: () => ['ender update'],
	},
	{
		id: 'forge-dependency',
		pattern: /Mod ID: '([^']+)', Requested by: '([^']+)', Expected range: '([^']+)', Actual version: '([^']+)'/g,
		mods: ([, needed, by]) => [by, needed],
		say: ([, needed, by, range, actual]) =>
			actual === '[MISSING]'
				? `${by} needs ${needed} ${range}, which is not installed`
				: `${by} needs ${needed} ${range}, and ${actual} is installed`,
		fix: ({ match: [, needed, , , actual] }) => [actual === '[MISSING]' ? `ender add ${needed}` : 'ender update'],
	},
	{
		id: 'incompatible',
		pattern: /^.* is incompatible with .*$/gm,
		mods: ([line]) => clashIn(line),
		say: ([line]) => {
			const [declared, other] = clashIn(line);

			return declared && other
				? `${declared} declares that it cannot run with ${other}`
				: 'Two mods declare that they cannot run together';
		},
		fix: ({ blamed }) =>
			blamed
				.slice(0, 1)
				.filter(mod => mod.spec)
				.map(mod => `ender drop ${mod.spec}`),
	},
	{
		id: 'breaks',
		pattern: /^[\s-]*(.+?) breaks (?:all versions|version \S+) of (?:[\w.-]+:)?([\w.-]+), which is present!$/gm,
		named: ([, declared]) => [declared],
		say: ([, declared, other]) => `${declared} declares that it cannot run with ${other}`,
	},
	{
		id: 'wrong-loader',
		pattern: WRONG_LOADER,
		files: ([, path]) => [path],
		say: ([, path, mod, forge, oldForge, bukkit]) =>
			`${fileName(path)} is ${bukkit ? 'a Bukkit plugin' : `for ${mod ?? forge ?? oldForge}`}, not this instance's loader`,
	},
	{
		id: 'mixin-config',
		pattern:
			/A mixin config named (\S+) was declared in (\S+), but doesn't exist|A mixin config named (\S+) is provided by both (\S+) and (\S+)/g,
		files: ([, , declaredIn, , first, second]) => [declaredIn ?? first, second].filter(Boolean),
		say: ([, missing, , doubled]) =>
			missing
				? `A mod declares a Mixin config, ${missing}, that its jar does not hold`
				: `Two mods hold the same Mixin config, ${doubled}`,
	},
	{
		id: 'dangling-entrypoint',
		pattern:
			/File (\S+) contains mod entrypoint class (\S+) for mod with id (\S+), which does not exist or is not in the same file/g,
		files: ([, path]) => [path],
		say: ([, path, , id]) => `${fileName(path)} starts a mod, ${id}, that it does not hold: a broken build`,
	},
	{
		id: 'duplicate',
		pattern:
			/Mod ID: '([^']+)' from mod files:|Mod (\S+) is present in multiple files|Duplicate mods? found.*?\(([\w.-]+)\)/g,
		mods: ([, a, b, c]) => [a ?? b ?? c],
		say: () => 'The same mod is in the mods folder twice',
		fix: () => ['ender sync'],
	},
	{
		id: 'mod-crashed',
		pattern:
			/Could not execute entrypoint stage '.*?' due to errors, provided by '([^']+)'|Caught exception from .*? \(([\w.-]+)\)|\(([\w.-]+)\) (?:has failed to load correctly|has class loading errors|encountered an error (?:during|while dispatching) the)/g,
		mods: ([, fabric, forge, failed]) => [fabric ?? forge ?? failed],
		say: () => 'A mod crashed as the game loaded it',
	},
	{
		id: 'mixin',
		pattern:
			/Mixin (?:apply|prepare) for mod ([\w.-]+) failed|Mixin \[[^\]]*? from mod ([\w.-]+)\] from phase|Mixin application of .+? \(([\w.-]+)\) has failed/g,
		mods: ([, a, b, c]) => [a ?? b ?? c],
		say: () =>
			"A mod could not change the game's code as it meant to, most often because another mod or the game version moved it",
	},
	{
		id: 'dependency-wrong-side',
		pattern: /^.*requires .* which is disabled for this environment.*$/gm,
		mods: ([line]) => idsIn(line).slice(0, 1),
		say: ([line]) => `A mod needs ${neededIn(line) ?? 'another'}, which loads only on the other side, client or server`,
	},
	{
		id: 'dependency-blocked',
		pattern: /^.*requires .* which can't be loaded due to other constraints.*$/gm,
		say: ([line]) =>
			`A mod needs ${neededIn(line) ?? 'another'}, which could not load for another problem in this list: answer that one first`,
		fix: () => [],
	},
	{
		id: 'java-too-old',
		pattern: /UnsupportedClassVersionError: .*?class file version (\d+)\.\d+/g,
		say: ([, classVersion]) => `Something in this instance needs Java ${javaOf(classVersion)} or newer`,
		fix: ({ match: [, classVersion] }) => [
			'ender java list',
			`ender set javaPath <path to a Java ${javaOf(classVersion)}>`,
		],
	},
	{
		id: 'out-of-memory',
		pattern: /java\.lang\.OutOfMemoryError: (Java heap space|Metaspace|GC overhead limit exceeded)/g,
		say: () => 'The game ran out of the memory ender gives it',
		fix: ({ memoryMax }) => [`ender set memory.max ${Math.ceil((memoryMax * 1.5) / 512) * 512}`],
	},
	{
		id: 'not-enough-memory',
		pattern:
			/insufficient memory for the Java Runtime Environment|Could not reserve enough space for (?:object|\d+\w*) heap/g,
		say: () => 'This computer could not give the game the memory ender asked for',
		fix: ({ memoryMax }) => [`ender set memory.max ${Math.max(1024, Math.floor((memoryMax * 0.75) / 512) * 512)}`],
	},
	{
		id: 'client-on-server',
		pattern:
			/Cannot load class (\S+) in environment type SERVER|Attempted to load class (\S+) for invalid dist DEDICATED_SERVER/g,
		say: ([, fabric, forge]) => `A client-only mod's code ran on the server: ${fabric ?? forge}`,
	},
	{
		id: 'graphics-driver',
		pattern:
			/# C {2}\[(atio6axx|atioglxx|nvoglv(?:32|64)|ig\w*icd(?:32|64)|libnvidia-glcore|iris_dri|radeonsi_dri)|Pixel format not accelerated|GLFW error 65542|does not appear to support OpenGL/g,
		say: ([, library]) =>
			library
				? `The graphics driver crashed (${library}); updating it is the usual fix`
				: 'The graphics driver does not offer the OpenGL the game needs; updating it is the usual fix',
	},
	{
		id: 'missing-code',
		pattern: /java\.lang\.(NoSuchMethodError|NoClassDefFoundError|NoSuchFieldError): '?([\w/.$<>() ;[]+)/g,
		say: ([, error, what]) =>
			`A mod called code that is not there (${error}: ${what.trim()}), most often because a mod it builds on changed`,
	},
];

/** Whether the system, not the game, ended it: Linux's out-of-memory killer sends SIGKILL, which reads as exit 137. */
export const wasKilled = ending => ending.signal === 'SIGKILL' || (ending.code === 137 && !ending.crashReport);

/** The lock entries behind each mod id, by the ids each installed jar declares. */
export const ownersOf = (lock, idsByChecksum) => {
	const owners = new Map();

	for (const entry of lock?.mods ?? []) {
		for (const id of idsByChecksum[entry.checksum] ?? []) owners.set(id, entry);
	}

	return owners;
};

const spellingOf = entry =>
	entry.source === 'local' || entry.source === 'url' ? undefined : specFor(entry.source, entry.id);

/** A mod a finding blames: where ender has it from, and the build it had at the last good launch, if another. */
const blamedEntry = (entry, changed, extra = {}) => {
	const change = changed.find(({ key }) => key === entry.key);

	return {
		...extra,
		key: entry.key,
		version: entry.version,
		...(spellingOf(entry) ? { spec: spellingOf(entry) } : {}),
		...(change ? { was: change.from } : {}),
	};
};

/** A mod a finding names by its mod id, found among what is installed when it is. */
const blamedMod = (id, owners, changed) =>
	owners.has(id) ? blamedEntry(owners.get(id), changed, { modId: id }) : { modId: id };

/**
 * The classes a stack trace runs through, innermost first: Java's own frames, as a crash report or log prints them,
 * with or without a module or class loader before the class, and the Java frames of a JVM crash file.
 */
export const framesIn = text =>
	[...text.matchAll(/^\s*(?:at (?:[^\s(]*\/)?|j {2})([A-Za-z_$][\w$]*(?:\.[\w$]+)+)\.[\w$<>]+\(/gm)].map(
		([, owner]) => owner,
	);

/** The Mixin configs a text names, which each mod's jar declares and holds. */
export const mixinConfigsIn = text => [...new Set(text.match(/[\w.-]*mixins?[\w.-]*\.json/gi) ?? [])];

/** What is never a mod's own code, so a frame in it blames no one. */
const NOT_A_MOD =
	/^(java|javax|jdk|sun|com\.sun|net\.minecraft|com\.mojang|org\.lwjgl|org\.spongepowered|net\.fabricmc\.loader|net\.neoforged\.fml|net\.minecraftforge\.fml|cpw\.mods|io\.netty|com\.google|org\.apache)\./;

/** The first installed mod whose code a trace runs through, by the jar holding each class. */
const firstInStack = (text, jarOf, changed) => {
	for (const owner of framesIn(text)) {
		if (NOT_A_MOD.test(owner)) continue;

		const entry = jarOf(owner);

		if (entry) return blamedEntry(entry, changed, { by: 'stack', inClass: owner });
	}

	return undefined;
};

/** How far past a match its stack trace is looked for: a log holds many traces, and the one after it is its own. */
const TRACE_SPAN = 8000;

/** Rules whose message names no mod, or one that may not be installed, whose trace or configs then name it. */
const BLAMED_BY_CODE = new Set(['mod-crashed', 'mixin', 'missing-code', 'client-on-server', 'java-too-old']);

/** Takes a blamed mod back to its build from the last good launch, or out, when nothing better is known. */
const backOrOut = blamed =>
	blamed
		.filter(mod => mod.spec)
		.map(mod => (mod.was === undefined ? `ender drop ${mod.spec}` : `ender add ${mod.spec}@${mod.was}`));

/**
 * What the game left behind, read for every rule: `texts` the crash report, the JVM's report and the log, each as
 * text; `lock` and `idsByChecksum` to tell which installed mod a mod id is; `changes` what changed since the last
 * good launch, as lockChanges gives it; `memoryMax` the megabytes the game was given; `jarOf`, `configOf` and
 * `namedOf` the installed mod behind a class, a Mixin config and a display name, as codeOwners reads them.
 */
export const diagnose = ({
	texts: written,
	lock,
	idsByChecksum = {},
	changes,
	ending = {},
	memoryMax = 4096,
	jarOf = () => undefined,
	configOf = () => undefined,
	namedOf = () => undefined,
}) => {
	const texts = Object.fromEntries(
		Object.entries(written).map(([kind, text]) => [kind, text?.replaceAll('\r\n', '\n')]),
	);
	const owners = ownersOf(lock, idsByChecksum);
	const changed = changes?.changed ?? [];
	const findings = [];
	const seen = new Set();

	for (const text of Object.values(texts).filter(Boolean)) {
		const plain = text.replaceAll(PLAIN, '');

		for (const rule of RULES) {
			for (const match of plain.matchAll(rule.pattern)) {
				const blamed = [
					...[...new Set(rule.mods?.(match).filter(Boolean) ?? [])].map(id => blamedMod(id, owners, changed)),
					...(rule.named?.(match) ?? [])
						.map(namedOf)
						.filter(Boolean)
						.map(entry => blamedEntry(entry, changed, { by: 'name' })),
					...(rule.files?.(match) ?? [])
						.map(path => lock?.mods?.find(entry => entry.filename === fileName(path)))
						.filter(Boolean)
						.map(entry => blamedEntry(entry, changed, { by: 'file' })),
				];

				if (BLAMED_BY_CODE.has(rule.id) && !blamed.some(mod => mod.key)) {
					const byConfig = mixinConfigsIn(match[0]).map(configOf).find(Boolean);
					const byStack = byConfig
						? undefined
						: firstInStack(plain.slice(match.index, match.index + TRACE_SPAN), jarOf, changed);

					if (byConfig) blamed.push(blamedEntry(byConfig, changed, { by: 'mixin config' }));
					if (byStack) blamed.push(byStack);
				}

				const said = rule.say(match);
				const once = `${rule.id}\n${said}`;

				if (seen.has(once)) continue;

				seen.add(once);
				findings.push({
					rule: rule.id,
					said,
					mods: blamed,
					fix: rule.fix?.({ match, blamed, memoryMax }) ?? backOrOut(blamed),
				});
			}
		}
	}

	const report = texts.crashReport ?? texts.jvmCrash;
	const suspect =
		findings.length === 0 && report ? firstInStack(report.replaceAll(PLAIN, ''), jarOf, changed) : undefined;

	if (suspect) {
		findings.push({
			rule: 'in-the-stack',
			said: `ender knows no message in it, but the crash went through ${suspect.spec ?? suspect.key}'s code, in ${suspect.inClass}`,
			mods: [suspect],
			fix: backOrOut([suspect]),
		});
	}

	const frame =
		findings.length === 0 ? /^# Problematic frame:\n# ([CV]) {2}\[([^\]+]+)/m.exec(texts.jvmCrash ?? '') : undefined;

	if (frame) {
		findings.push({
			rule: 'jvm-crash',
			said:
				frame[1] === 'V'
					? `Java itself crashed, in ${frame[2]}, with no mod's code under it; another Java build is the usual fix`
					: `The game crashed in native code, ${frame[2]}, with no mod's code under it`,
			mods: [],
			fix: frame[1] === 'V' ? ['ender java list'] : [],
		});
	}

	if (findings.length === 0 && wasKilled(ending)) {
		findings.push({
			rule: 'killed',
			said: 'The system stopped the game from outside it, most often for running out of memory',
			mods: [],
			fix: [`ender set memory.max ${Math.max(1024, Math.floor((memoryMax * 0.75) / 512) * 512)}`],
		});
	}

	return { findings, changes };
};
