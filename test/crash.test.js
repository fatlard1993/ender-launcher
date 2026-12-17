import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { diagnose } from '../src/crash';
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
		expect(await runCopying(['sh', '-c', 'kill -9 $$'], { cwd: home, env: {} }, log)).toMatchObject({
			signal: 'SIGKILL',
		});
	});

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
			one(
				"Mod 'Sodium Extra' (sodium-extra) 0.6.0 requires version 0.6.0 or later of mod 'Sodium' (sodium), which is missing!",
			)[0],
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
