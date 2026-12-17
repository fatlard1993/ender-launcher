/**
 * Why a game crashed, read from what it left behind: each rule a message Minecraft, its loaders, Mixin or the JVM is
 * known to print, the mods it names, and the ender command that answers it. Pure, so each rule is pinned by a log.
 */
import { specFor } from './mods/spec';

const PLAIN = /§./g;

/** Java's class file version, as UnsupportedClassVersionError names it, is the Java release plus 44. */
const javaOf = classVersion => Number(classVersion) - 44;

const idsIn = text => [...text.matchAll(/\(([a-z][\w.-]*)\)/g)].map(([, id]) => id);

/**
 * Each rule: `id`, the `pattern` it reads (global, so every match counts), the `mods` a match names by mod id, and
 * what to `say`. `fix` names the command, given what the diagnosis knows; a rule without mods blames none.
 */
export const RULES = [
	{
		id: 'missing-dependency',
		pattern: /^.*requires .* which is missing!?$/gm,
		mods: ([line]) => idsIn(line).slice(0, 1),
		say: ([line]) => `A mod needs ${idsIn(line).at(-1)}, which is not installed`,
		fix: ({ match }) => [`ender add ${idsIn(match[0]).at(-1)}`],
	},
	{
		id: 'wrong-dependency-version',
		pattern: /^.*requires .* but only the wrong versions? (?:is|are) present.*$/gm,
		mods: ([line]) => idsIn(line),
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
		mods: ([line]) => idsIn(line),
		say: () => 'Two mods declare that they cannot run together',
		fix: ({ blamed }) => blamed.slice(-1).map(mod => `ender drop ${mod.spec}`),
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
			/Could not execute entrypoint stage '.*?' due to errors, provided by '([^']+)'|Caught exception from .*? \(([\w.-]+)\)/g,
		mods: ([, fabric, forge]) => [fabric ?? forge],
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

/** A mod a finding names: its mod id, and where ender has it from, with what it was at the last good launch. */
const blamedMod = (id, owners, changed) => {
	const entry = owners.get(id);

	if (!entry) return { modId: id };

	const change = changed.find(({ key }) => key === entry.key);

	return {
		modId: id,
		key: entry.key,
		version: entry.version,
		...(spellingOf(entry) ? { spec: spellingOf(entry) } : {}),
		...(change ? { was: change.from } : {}),
	};
};

/** Takes a blamed mod back to its build from the last good launch, or out, when nothing better is known. */
const backOrOut = blamed =>
	blamed
		.filter(mod => mod.spec)
		.map(mod => (mod.was === undefined ? `ender drop ${mod.spec}` : `ender add ${mod.spec}@${mod.was}`));

/**
 * What the game left behind, read for every rule: `texts` the crash report, the JVM's report and the log, each as
 * text; `lock` and `idsByChecksum` to tell which installed mod a mod id is; `changes` what changed since the last
 * good launch, as lockChanges gives it; `memoryMax` the megabytes the game was given.
 */
export const diagnose = ({ texts, lock, idsByChecksum = {}, changes, ending = {}, memoryMax = 4096 }) => {
	const owners = ownersOf(lock, idsByChecksum);
	const changed = changes?.changed ?? [];
	const findings = [];
	const seen = new Set();

	for (const text of Object.values(texts).filter(Boolean)) {
		const plain = text.replaceAll(PLAIN, '');

		for (const rule of RULES) {
			for (const match of plain.matchAll(rule.pattern)) {
				const blamed = [...new Set(rule.mods?.(match).filter(Boolean) ?? [])].map(id => blamedMod(id, owners, changed));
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
