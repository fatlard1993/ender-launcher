import { mkdir, mkdtemp, readFile, readdir, rename, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { codeOwners } from '../src/commands/crash';
import { diagnose, framesIn } from '../src/crash';
import {
	LOGS_KEPT,
	launchLogFor,
	lockChanges,
	readHistory,
	readLaunches,
	recordLaunch,
	recordSync,
} from '../src/instance/history';
import { endedSentence, endingOf, jvmCrashSince, runCopying } from '../src/launch';
import { jar } from './jars';

let home, previous;

beforeEach(async () => {
	home = await mkdtemp(join(tmpdir(), 'ender-crash-'));
	previous = process.env.ENDER_HOME;
	process.env.ENDER_HOME = home;
});

afterEach(async () => {
	if (previous === undefined) delete process.env.ENDER_HOME;
	else process.env.ENDER_HOME = previous;

	await rm(home, { recursive: true, force: true });
});

const lock = mods => ({ mods });
const sodium = version => ({
	key: 'modrinth:sodium',
	source: 'modrinth',
	id: 'sodium',
	version,
	checksum: `sha1:${version}`,
});
const idsByChecksum = { 'sha1:0.6.1': ['sodium'], 'sha1:0.6.0': ['sodium'] };

const one = (text, extra = {}) => diagnose({ texts: { log: text }, ...extra }).findings;

describe('what changed between two locks', () => {
	test('names each mod added, removed, and moved to another version, by its key', () => {
		const before = lock([sodium('0.6.0'), { key: 'github:a/b', version: '1.0' }]);
		const after = lock([sodium('0.6.1'), { key: 'curseforge:jei', version: '19' }]);

		expect(lockChanges(before, after)).toEqual({
			added: [{ key: 'curseforge:jei', version: '19' }],
			removed: [{ key: 'github:a/b', version: '1.0' }],
			changed: [{ key: 'modrinth:sodium', from: '0.6.0', to: '0.6.1' }],
		});
	});

	test('a sync that changed nothing leaves no line in the history', async () => {
		const same = lock([sodium('0.6.0')]);

		expect(await recordSync('survival', same, same)).toBeUndefined();
		await recordSync('survival', same, lock([sodium('0.6.1')]), {
			cause: 'ender update',
			pack: { source: 'gh:me/pack', version: '1.4' },
		});

		const history = await readHistory('survival');

		expect(history).toHaveLength(1);
		expect(history[0]).toMatchObject({
			cause: 'ender update',
			pack: { version: '1.4' },
			changed: [{ key: 'modrinth:sodium', from: '0.6.0', to: '0.6.1' }],
		});
	});
});

describe('the record of each launch', () => {
	test('keeps the newest logs, the record of every launch outliving its log', async () => {
		const logs = [];

		for (let at = 0; at < LOGS_KEPT + 3; ++at) {
			const path = await launchLogFor('survival', Date.UTC(2026, 0, 1, 0, at));

			await writeFile(path, 'output');
			logs.push(path);
			await recordLaunch('survival', { code: 0, log: path });
		}

		expect(await Bun.file(logs[0]).exists()).toBe(false);
		expect(await Bun.file(logs.at(-1)).exists()).toBe(true);
		expect(await readLaunches('survival')).toHaveLength(LOGS_KEPT + 3);
	});

	test("finds the JVM's own crash file written since the launch, which the game's crash report never covers", async () => {
		const gameDir = join(home, 'game');
		const started = Date.now() - 1000;

		await mkdir(gameDir, { recursive: true });
		await writeFile(join(gameDir, 'hs_err_pid41.log'), 'old');
		await utimes(join(gameDir, 'hs_err_pid41.log'), new Date(started - 60_000), new Date(started - 60_000));

		expect(await jvmCrashSince(gameDir, started)).toBeUndefined();

		await writeFile(join(gameDir, 'hs_err_pid42.log'), '# C  [nvoglv64.dll+0x1]');

		expect(await jvmCrashSince(gameDir, started)).toBe(join(gameDir, 'hs_err_pid42.log'));

		const ending = await endingOf({ gameDir }, { code: 1, started, ended: started + 500 });

		expect(ending).toMatchObject({ code: 1, jvmCrash: join(gameDir, 'hs_err_pid42.log') });
		expect(endedSentence('survival', ending).line).toContain('Java itself crashed, below the game');
	});

	test("prints the game's output where ender prints, and keeps a copy of both streams in the launch's log", async () => {
		const printed = [];
		const sink = { write: chunk => printed.push(Buffer.from(chunk).toString()) };
		const log = join(home, 'launch.log');
		const ended = await runCopying(['sh', '-c', 'echo loading; echo broke >&2; exit 3'], { cwd: home, env: {} }, log, {
			out: sink,
			err: sink,
		});

		expect(ended).toEqual({ code: 3 });
		expect(printed.join('').split('\n').filter(Boolean).toSorted()).toEqual(['broke', 'loading']);
		expect((await Bun.file(log).text()).split('\n').filter(Boolean).toSorted()).toEqual(['broke', 'loading']);
	});

	test.skipIf(process.platform === 'win32')(
		'says a game that was killed was ended by a signal, where the system has them',
		async () => {
			expect(
				await runCopying(['sh', '-c', 'kill -9 $$'], { cwd: home, env: {} }, join(home, 'launch.log')),
			).toMatchObject({
				signal: 'SIGKILL',
			});
		},
	);

	test('says a game the system killed was killed, not that it ended with exit 137', () => {
		const said = endedSentence('survival', { code: 137, log: '/x.log' });

		expect(said.title).toBe('survival was stopped by the system');
		expect(said.line).toContain('running out of memory');
		expect(endedSentence('survival', { code: 0 }).title).toBe('survival closed');
	});
});

describe('reading why it crashed', () => {
	test('a mod that crashed and changed since the last good launch is taken back to the build that worked', () => {
		const now = lock([sodium('0.6.1')]);
		const [finding] = one(
			"Could not execute entrypoint stage 'client' due to errors, provided by 'sodium' at 'net.caffeinemc.Sodium'!",
			{ lock: now, idsByChecksum, changes: lockChanges(lock([sodium('0.6.0')]), now) },
		);

		expect(finding).toMatchObject({
			rule: 'mod-crashed',
			mods: [{ modId: 'sodium', spec: 'mr:sodium', version: '0.6.1', was: '0.6.0' }],
			fix: ['ender add mr:sodium@0.6.0'],
		});
	});

	test('a mod that crashed but has not changed is offered out, and a mod id ender does not hold is still named', () => {
		const now = lock([sodium('0.6.1')]);

		expect(one('Caught exception from Sodium (sodium)', { lock: now, idsByChecksum })[0].fix).toEqual([
			'ender drop mr:sodium',
		]);
		expect(one('Caught exception from Mystery (mystery)')[0]).toMatchObject({ mods: [{ modId: 'mystery' }], fix: [] });
	});

	test("names the mod a Mixin failure belongs to, by each loader's wording", () => {
		for (const line of [
			'Mixin apply for mod sodium failed sodium.mixins.json:MixinA from mod sodium -> net.minecraft.X',
			'Mixin [sodium.mixins.json:MixinA from mod sodium] from phase [DEFAULT] in config [sodium.mixins.json] FAILED',
			'§cMixin application of MixinA from sodium.mixins.json (sodium) has failed',
		]) {
			expect(one(line)[0]).toMatchObject({ rule: 'mixin', mods: [{ modId: 'sodium' }] });
		}
	});

	test("Fabric's missing dependency is installed, and Forge's says who asked for what", () => {
		expect(
			one("Mod 'Sodium Extra' (sodium-extra) 0.6.0 requires version 0.6.0 or later of sodium, which is missing!")[0],
		).toMatchObject({ rule: 'missing-dependency', mods: [{ modId: 'sodium-extra' }], fix: ['ender add sodium'] });

		const [forge] = one(
			"\tMod ID: 'architectury', Requested by: 'rei', Expected range: '[9.1,)', Actual version: '[MISSING]'",
		);

		expect(forge.said).toBe('rei needs architectury [9.1,), which is not installed');
		expect(forge.fix).toEqual(['ender add architectury']);
	});

	test('a mod built for a newer Java says which Java, and memory runs out by a size ender can set', () => {
		expect(
			one(
				'java.lang.UnsupportedClassVersionError: a/B has been compiled by a more recent version of the Java Runtime (class file version 65.0)',
			)[0].said,
		).toBe('Something in this instance needs Java 21 or newer');
		expect(one('java.lang.OutOfMemoryError: Java heap space', { memoryMax: 4096 })[0].fix).toEqual([
			'ender set memory.max 6144',
		]);
		expect(one('There is insufficient memory for the Java Runtime Environment to continue.')[0].fix).toEqual([
			'ender set memory.max 3072',
		]);
	});

	test('a graphics driver crash names the driver, and a client-only class on a server names the class', () => {
		expect(one('# C  [atio6axx.dll+0x1a2b]')[0].said).toContain('atio6axx');
		expect(
			one('Attempted to load class net/minecraft/client/gui/screens/Screen for invalid dist DEDICATED_SERVER')[0].said,
		).toContain('net/minecraft/client/gui/screens/Screen');
	});

	test('a game the system killed with nothing written is told as such, and one finding said once', () => {
		expect(diagnose({ texts: {}, ending: { code: 137 } }).findings[0].rule).toBe('killed');
		expect(
			one('java.lang.OutOfMemoryError: Java heap space\njava.lang.OutOfMemoryError: Java heap space'),
		).toHaveLength(1);
		expect(one('[Render thread/INFO]: Loading 12 mods')).toEqual([]);
	});
});

describe('a crash before any launch closed on its own', () => {
	test('is read, with nothing earlier to compare it with, rather than failing for want of last-good.json', async () => {
		const instances = await import('../src/instance');
		const { crash } = await import('../src/commands/crash');

		await instances.create('fresh');
		await instances.writeLock('fresh', { mods: [] });
		await recordLaunch('fresh', { code: 1 });

		const lines = [];
		const real = console.log;

		console.log = (...args) => lines.push(args.join(' '));

		try {
			expect(await crash({ positionals: ['fresh'], flags: {} })).toBe(0);
		} finally {
			console.log = real;
		}

		expect(lines.join('\n')).toContain('nothing to compare');
	});
});

describe('blaming the code a crash went through', () => {
	const installed = async () => {
		const modsDir = join(home, 'mods');

		await mkdir(modsDir, { recursive: true });

		const fabricModule = await jar(home, { 'net/fabricmc/fabric/impl/Render.class': 'x' });
		const api = await jar(home, {
			'fabric.mod.json': '{}',
			'META-INF/jars/fabric-rendering-v1.jar': await readFile(fabricModule),
			'com/google/gson/Gson.class': 'x',
		});
		const shiny = await jar(home, { 'me/shiny/Renderer.class': 'x', 'shiny.mixins.json': '{}' });

		await rename(api, join(modsDir, 'fabric-api.jar'));
		await rename(shiny, join(modsDir, 'shiny.jar'));

		const lock = {
			mods: [
				{
					key: 'modrinth:fabric-api',
					source: 'modrinth',
					id: 'fabric-api',
					version: '0.100',
					filename: 'fabric-api.jar',
				},
				{ key: 'github:me/shiny', source: 'github', id: 'me/shiny', version: '2.0', filename: 'shiny.jar' },
			],
		};

		return { lock, owners: await codeOwners(modsDir, lock) };
	};

	test("reads the frames of a trace, with a module or class loader before the class, and a JVM crash file's", () => {
		expect(
			framesIn(
				'\tat java.base/java.lang.Thread.run(Thread.java:1)\n\tat knot//me.shiny.Renderer.draw(Renderer.java:9)\nj  me.shiny.Renderer.flush()V+3',
			),
		).toEqual(['java.lang.Thread', 'me.shiny.Renderer', 'me.shiny.Renderer']);
	});

	test('finds the jar holding a class, and a class in a jar a mod bundles, and the jar declaring a Mixin config', async () => {
		const { owners } = await installed();

		expect(owners.jarOf('me.shiny.Renderer').key).toBe('github:me/shiny');
		expect(owners.jarOf('net.fabricmc.fabric.impl.Render').key).toBe('modrinth:fabric-api');
		expect(owners.configOf('shiny.mixins.json').key).toBe('github:me/shiny');
		expect(owners.jarOf('nobody.Here')).toBeUndefined();
	});

	test('a crash no rule knows names the first mod whose code it went through, past the game and Java', async () => {
		const { lock, owners } = await installed();
		const [finding] = diagnose({
			texts: {
				crashReport: [
					'java.lang.NullPointerException: boom',
					'\tat com.google.gson.Gson.fromJson(Gson.java:1)',
					'\tat net.minecraft.client.Minecraft.render(Minecraft.java:1)',
					'\tat me.shiny.Renderer.draw(Renderer.java:9)',
					'\tat net.fabricmc.fabric.impl.Render.go(Render.java:2)',
				].join('\n'),
			},
			lock,
			changes: lockChanges({ mods: [{ key: 'github:me/shiny', version: '1.9' }] }, lock),
			...owners,
		}).findings;

		expect(finding).toMatchObject({
			rule: 'in-the-stack',
			mods: [{ spec: 'gh:me/shiny', by: 'stack', inClass: 'me.shiny.Renderer', was: '1.9' }],
			fix: ['ender add gh:me/shiny@1.9'],
		});
	});

	test("Quilt's breakage blames the mod that declared it, by the display name its own jar gives, and no one for a name two jars share", async () => {
		const modsDir = join(home, 'mods');

		await mkdir(modsDir, { recursive: true });

		const indium = await jar(home, {
			'quilt.mod.json': JSON.stringify({ quilt_loader: { metadata: { name: 'Indium' } } }),
		});
		const sodium = await jar(home, { 'fabric.mod.json': JSON.stringify({ name: 'Sodium' }) });
		const twins = [
			await jar(home, { 'fabric.mod.json': '{"name": "Twin"}' }),
			await jar(home, { 'fabric.mod.json': '{"name": "twin"}' }),
		];

		await rename(indium, join(modsDir, 'indium.jar'));
		await rename(sodium, join(modsDir, 'sodium.jar'));
		await rename(twins[0], join(modsDir, 'twin-a.jar'));
		await rename(twins[1], join(modsDir, 'twin-b.jar'));

		const entry = (key, filename) => ({ key, source: 'modrinth', id: key.split(':')[1], version: '1.0', filename });
		const lock = {
			mods: [
				entry('modrinth:indium', 'indium.jar'),
				entry('modrinth:sodium', 'sodium.jar'),
				entry('modrinth:twin-a', 'twin-a.jar'),
				entry('modrinth:twin-b', 'twin-b.jar'),
			],
		};
		const owners = await codeOwners(modsDir, lock);
		const breaks = text => diagnose({ texts: { crashReport: text }, lock, ...owners }).findings[0];

		expect(owners.namedOf('Sodium').key).toBe('modrinth:sodium');
		expect(breaks('Indium breaks all versions of sodium, which is present!')).toMatchObject({
			rule: 'breaks',
			mods: [{ key: 'modrinth:indium', by: 'name' }],
			fix: ['ender drop mr:indium'],
		});
		expect(breaks('Twin breaks all versions of sodium, which is present!')).toMatchObject({ mods: [], fix: [] });
	});

	test('a Mixin failure that names no installed mod is blamed on the jar declaring its config', async () => {
		const { lock, owners } = await installed();
		const [finding] = diagnose({
			texts: { log: 'Mixin [shiny.mixins.json:RendererMixin from mod unknown] from phase [DEFAULT] in config FAILED' },
			lock,
			...owners,
		}).findings;

		expect(finding.mods.map(mod => mod.spec ?? mod.modId)).toEqual(['unknown', 'gh:me/shiny']);
		expect(finding.fix).toEqual(['ender drop gh:me/shiny']);
	});
});

describe('telling the index of a crash', () => {
	const diagnosis = {
		launch: { code: 1, log: '/home/someone/.local/share/ender-launcher/instances/survival/launches/x.log' },
		findings: [
			{ rule: 'graphics-driver', said: 'The graphics driver crashed', mods: [], fix: [] },
			{
				rule: 'mod-crashed',
				said: 'A mod crashed as the game loaded it',
				mods: [
					{ modId: 'shiny', key: 'github:me/shiny', version: '2.0', spec: 'gh:me/shiny', was: '1.9' },
					{ modId: 'mystery' },
				],
				fix: ['ender add gh:me/shiny@1.9'],
			},
		],
	};
	const manifest = { name: 'survival', minecraft: '26.3', loader: { type: 'fabric', version: '0.17.0' } };

	test('sends the first finding that blamed an installed mod: its rule, those mods by key and build, and the game alone', async () => {
		const { shareCrash } = await import('../src/commands/crash');
		const { crashOf, issueBody } = await import('../src/indexIssues');
		const filed = [];
		const shared = await shareCrash(manifest, diagnosis, {
			file: async (kind, answer) => {
				filed.push([kind, answer]);

				return { number: 7, url: 'https://github.com/fatlard1993/ender-index/issues/7' };
			},
		});

		expect(filed).toHaveLength(1);
		expect(filed[0][0]).toBe('crash');

		const body = issueBody('crash', shared.answer);

		expect(body).not.toContain('/home/');
		expect(body).not.toContain('mystery');
		expect(crashOf(body)).toEqual({
			rule: 'mod-crashed',
			mods: [{ key: 'github:me/shiny', version: '2.0' }],
			game: expect.stringMatching(/^Minecraft 26\.3, fabric 0\.17\.0, ender \d/),
		});
	});

	test("sends nothing for a crash that blamed no installed mod or is not a mod's own fault, and reads no crash from another issue", async () => {
		const { shareCrash } = await import('../src/commands/crash');
		const { crashOf } = await import('../src/indexIssues');
		let asked = false;
		const file = async () => {
			asked = true;
		};

		const { diagnosisJson } = await import('../src/commands/crash');

		expect(await shareCrash(manifest, { findings: [diagnosis.findings[0]] }, { file })).toBeUndefined();
		expect(diagnosisJson({ findings: [diagnosis.findings[0]] }).shareable).toBe(false);
		expect(diagnosisJson(diagnosis).shareable).toBe(true);
		expect(diagnosisJson(undefined)).toEqual({ launch: null, findings: [], shareable: false });

		const blaming = rule => ({
			findings: [{ rule, said: '', fix: [], mods: [{ key: 'github:me/shiny', version: '2.0' }] }],
		});

		for (const rule of [
			'mod-crashed',
			'mixin',
			'missing-code',
			'in-the-stack',
			'mixin-config',
			'dangling-entrypoint',
		]) {
			expect([rule, diagnosisJson(blaming(rule)).shareable]).toEqual([rule, true]);
		}

		for (const rule of [
			'wrong-loader',
			'missing-dependency',
			'wrong-dependency-version',
			'forge-dependency',
			'dependency-wrong-side',
			'duplicate',
			'java-too-old',
			'incompatible',
			'breaks',
			'client-on-server',
		]) {
			expect([rule, diagnosisJson(blaming(rule)).shareable]).toEqual([rule, false]);
			expect(await shareCrash(manifest, blaming(rule), { file })).toBeUndefined();
		}

		expect(asked).toBe(false);
		expect(asked).toBe(false);
		expect(crashOf('### Mod\n\ngithub:a/b\n')).toBeUndefined();
		expect(crashOf('### Rule\n\nnot a rule!\n\n### Mods\n\ngithub:a/b 1.0\n')).toBeUndefined();
	});
});

describe('crashes as each loader and the JVM write them', () => {
	const fixture = async name =>
		(await readFile(join(import.meta.dir, 'fixtures', 'crashes', name), 'utf8')).replaceAll('\r\n', '\n');

	test('has every fixture in git, none of them caught by an ignore rule such as *.log', () => {
		const ignored = Bun.spawnSync(['git', 'ls-files', '--others', '--ignored', '--exclude-standard', 'fixtures'], {
			cwd: import.meta.dir,
		});

		expect(ignored.exitCode).toBe(0);
		expect(ignored.stdout.toString()).toBe('');
	});
	const installed = (key, id, version, filename) => ({
		key,
		source: key.split(':')[0],
		id,
		version,
		checksum: `sha1:${id}`,
		filename,
	});
	const shiny = installed('github:example/shiny', 'shinymod', '2.0.0', 'shinymod-2.0.0.jar');
	const mods = [
		shiny,
		installed('modrinth:sodium', 'sodium', '0.5.11+mc1.21', 'sodium-0.5.11.jar'),
		installed('modrinth:iris', 'iris', '1.8.1', 'iris-1.8.1-fabric.jar'),
		installed('modrinth:indium', 'indium', '1.0.35', 'indium.jar'),
		installed('modrinth:modmenu', 'modmenu', '11.0.3', 'modmenu.jar'),
		installed('curseforge:oldmod', 'oldmod', '1.4.0', 'oldmod-1.4.0.jar'),
	];
	const read = async (name, extra = {}, lineEnd = '\n') => {
		const kinds = { log: 'log', txt: 'crashReport' };
		const kind = name.startsWith('hs_err') ? 'jvmCrash' : kinds[name.split('.').at(-1)];

		return diagnose({
			texts: { [kind]: (await fixture(name)).replaceAll('\n', lineEnd) },
			lock: { mods },
			idsByChecksum: Object.fromEntries(mods.map(mod => [mod.checksum, [mod.id]])),
			memoryMax: 4096,
			...extra,
		}).findings.map(({ rule, said, mods: blamed, fix }) => ({
			rule,
			said,
			mods: blamed.map(mod => mod.key ?? mod.modId),
			fix,
		}));
	};

	test("Fabric's resolution: the missing mod by its bare id, not the mod that asked, and the mod that declared a clash dropped", async () => {
		expect(await read('fabric-dependencies.log')).toEqual([
			{
				rule: 'missing-dependency',
				said: 'A mod needs fabric-api, which is not installed',
				mods: ['modrinth:modmenu'],
				fix: ['ender add fabric-api'],
			},
			expect.objectContaining({
				rule: 'wrong-dependency-version',
				mods: ['modrinth:iris', 'modrinth:sodium'],
				fix: ['ender update'],
			}),
			{
				rule: 'incompatible',
				said: 'indium declares that it cannot run with sodium',
				mods: ['modrinth:indium', 'modrinth:sodium'],
				fix: ['ender drop mr:indium'],
			},
		]);
	});

	test("NeoForge's dependencies and incompatibilities, by the ids it quotes", async () => {
		expect(await read('neoforge-dependencies.log')).toEqual([
			expect.objectContaining({
				said: 'shinymod needs geckolib [4.7,), which is not installed',
				fix: ['ender add geckolib'],
			}),
			expect.objectContaining({
				said: 'oldmod needs neoforge [20.4,20.5), and 21.1.77 is installed',
				fix: ['ender update'],
			}),
			expect.objectContaining({
				rule: 'incompatible',
				said: 'shinymod declares that it cannot run with oldmod',
				mods: ['github:example/shiny', 'curseforge:oldmod'],
			}),
		]);
	});

	test.each(['fabric-entrypoint.txt', 'neoforge-mod-failed.txt', 'forge-event-phase.txt'])(
		'%s names the mod that failed by its id, with no help from the stack',
		async name => {
			expect(await read(name)).toEqual([
				expect.objectContaining({ rule: 'mod-crashed', mods: ['github:example/shiny'] }),
			]);
		},
	);

	test('a Mixin that failed, logged twice over, is one finding for its mod', async () => {
		expect(await read('fabric-mixin.log')).toEqual([
			expect.objectContaining({ rule: 'mixin', mods: ['github:example/shiny'] }),
		]);
	});

	test("the JVM's own crash: a graphics driver by its library, and a mod's native code by the Java frames under it", async () => {
		expect(await read('hs_err_pid-driver.log')).toEqual([
			expect.objectContaining({
				rule: 'graphics-driver',
				said: expect.stringContaining('atio6axx'),
				mods: [],
				fix: [],
			}),
		]);
		expect(
			await read('hs_err_pid-mod.log', {
				jarOf: owner => (owner.startsWith('com.example.shiny.') ? shiny : undefined),
			}),
		).toEqual([expect.objectContaining({ rule: 'in-the-stack', mods: ['github:example/shiny'] })]);
	});

	test("Quilt's errors: the missing mod by its id under any maven group, a wrong version, and a breakage blaming no mod it names only by display name", async () => {
		expect(await read('quilt-dependencies.txt')).toEqual([
			expect.objectContaining({
				rule: 'missing-dependency',
				said: 'A mod needs fabric-api, which is not installed',
				fix: ['ender add fabric-api'],
			}),
			expect.objectContaining({ rule: 'missing-dependency', fix: ['ender add geckolib'] }),
			expect.objectContaining({ rule: 'wrong-dependency-version', mods: ['modrinth:sodium'], fix: ['ender update'] }),
			{ rule: 'breaks', said: 'Indium declares that it cannot run with sodium', mods: [], fix: [] },
		]);
	});

	test("Fabric's dependency on a mod for the other side, and one held back by another problem", async () => {
		expect(await read('fabric-environment.log')).toEqual([
			expect.objectContaining({
				rule: 'dependency-wrong-side',
				said: 'A mod needs shinymod, which loads only on the other side, client or server',
				mods: ['shinyaddon'],
			}),
			{
				rule: 'dependency-blocked',
				said: 'A mod needs sodium, which could not load for another problem in this list: answer that one first',
				mods: [],
				fix: [],
			},
		]);
	});

	test("NeoForge's files it cannot load, a Mixin config a jar lacks, and an entrypoint for a mod not there, each blamed by its file", async () => {
		expect(await read('neoforge-files.log')).toEqual([
			expect.objectContaining({
				rule: 'wrong-loader',
				said: "iris-1.8.1-fabric.jar is for Fabric, not this instance's loader",
				mods: ['modrinth:iris'],
				fix: ['ender drop mr:iris'],
			}),
			expect.objectContaining({
				rule: 'wrong-loader',
				said: "oldmod-1.4.0.jar is for Minecraft Forge, not this instance's loader",
				mods: ['curseforge:oldmod'],
			}),
			{
				rule: 'wrong-loader',
				said: "SomePlugin.jar is a Bukkit plugin, not this instance's loader",
				mods: [],
				fix: [],
			},
			expect.objectContaining({ rule: 'mixin-config', mods: ['github:example/shiny'] }),
			expect.objectContaining({
				rule: 'dangling-entrypoint',
				said: 'sodium-0.5.11.jar starts a mod, sodiumx, that it does not hold: a broken build',
				mods: ['modrinth:sodium'],
			}),
		]);
	});

	test('reads each the same with the CRLF line endings Java writes on Windows', async () => {
		const names = (await readdir(join(import.meta.dir, 'fixtures', 'crashes'))).toSorted();

		expect(names.length).toBeGreaterThan(10);

		for (const name of names) {
			const findings = await read(name);

			expect([name, findings.length > 0]).toEqual([name, true]);
			expect([name, await read(name, {}, '\r\n')]).toEqual([name, findings]);
		}
	});

	test("the JVM's crash with no mod under it: Java's own code, and native code, each said as such", async () => {
		expect(await read('hs_err_pid-jvm.log')).toEqual([
			{
				rule: 'jvm-crash',
				said: "Java itself crashed, in libjvm.so, with no mod's code under it; another Java build is the usual fix",
				mods: [],
				fix: ['ender java list'],
			},
		]);
		expect(await read('hs_err_pid-native.log')).toEqual([
			expect.objectContaining({
				rule: 'jvm-crash',
				said: "The game crashed in native code, libc.so.6, with no mod's code under it",
			}),
		]);
	});

	test('memory: the heap the game ran out of, and the system killing it from outside', async () => {
		expect(await read('out-of-memory.txt')).toEqual([
			expect.objectContaining({ rule: 'out-of-memory', fix: ['ender set memory.max 6144'] }),
		]);
		expect(
			diagnose({ texts: { log: '[Server thread/INFO]: Preparing spawn area: 84%' }, ending: { signal: 'SIGKILL' } })
				.findings,
		).toEqual([expect.objectContaining({ rule: 'killed', fix: ['ender set memory.max 3072'] })]);
	});
});
