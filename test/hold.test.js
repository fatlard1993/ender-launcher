import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { hold, releasePins } from '../src/commands/mods';
import * as instances from '../src/instance';

let home;
let previous;

beforeEach(async () => {
	home = await mkdtemp(join(tmpdir(), 'ender-hold-'));
	previous = process.env.ENDER_HOME;
	process.env.ENDER_HOME = home;
});

afterEach(async () => {
	if (previous === undefined) delete process.env.ENDER_HOME;
	else process.env.ENDER_HOME = previous;

	await rm(home, { recursive: true, force: true });
});

const said = async work => {
	const lines = [];
	const saved = [console.log, console.warn, console.error];

	console.log = console.warn = console.error = (...parts) => lines.push(parts.join(' '));

	try {
		return { code: await work(), lines };
	} finally {
		[console.log, console.warn, console.error] = saved;
	}
};

const survival = async (mods, lock = []) => {
	await instances.create('survival', { loader: { type: 'vanilla' }, mods });
	await instances.writeLock('survival', { mods: lock });
};

describe('ender hold', () => {
	test('an update leaves a held mod at its version and releases the pins beside it', () => {
		const { mods, unpinned } = releasePins({
			mods: [
				{ source: 'modrinth', id: 'sodium', version: '0.6.0', hold: true },
				{ source: 'modrinth', id: 'lithium', version: '0.14.0' },
			],
		});

		expect(unpinned).toBe(1);
		expect(mods).toEqual([
			{ source: 'modrinth', id: 'sodium', version: '0.6.0', hold: true },
			{ source: 'modrinth', id: 'lithium', version: undefined },
		]);
	});

	test('holds a mod at the build installed, and --release lets an update move it again', async () => {
		await survival(
			[{ source: 'modrinth', id: 'sodium' }],
			[{ key: 'modrinth:sodium', version: '0.6.0', filename: 'sodium.jar', requested: true }],
		);

		expect((await said(() => hold({ positionals: ['mr:sodium'], flags: { instance: 'survival' } }))).code).toBe(0);
		expect((await instances.read('survival')).mods).toEqual([
			{ source: 'modrinth', id: 'sodium', version: '0.6.0', hold: true },
		]);

		expect(
			(await said(() => hold({ positionals: ['mr:sodium'], flags: { instance: 'survival', release: true } }))).code,
		).toBe(0);
		expect((await instances.read('survival')).mods).toEqual([{ source: 'modrinth', id: 'sodium', version: '0.6.0' }]);
	});

	test('with no mod named lists what is held, one per line for a script or as JSON', async () => {
		await survival([
			{ source: 'modrinth', id: 'sodium', version: '0.6.0', hold: true },
			{ source: 'modrinth', id: 'lithium' },
		]);

		const { lines } = await said(() => hold({ positionals: [], flags: { instance: 'survival', json: true } }));

		expect(JSON.parse(lines.join('\n'))).toEqual([{ key: 'modrinth:sodium', version: '0.6.0' }]);
	});

	test('names what it could not hold, and fails: a mod not declared, or one with no version to hold at', async () => {
		await survival([{ source: 'modrinth', id: 'sodium' }]);

		const { code, lines } = await said(() =>
			hold({ positionals: ['mr:sodium', 'mr:iris'], flags: { instance: 'survival' } }),
		);

		expect(code).toBe(1);
		expect(lines.join('\n')).toContain('mr:iris is not declared');
		expect(lines.join('\n')).toContain('mr:sodium has no build installed');
		expect((await instances.read('survival')).mods).toEqual([{ source: 'modrinth', id: 'sodium' }]);
	});

	test("a pack's mod is held by pinning it over the pack's, which ender add does", async () => {
		await instances.create('packed', {
			loader: { type: 'vanilla' },
			mods: [{ source: 'modrinth', id: 'sodium', version: '0.6.0' }],
			pack: { source: 'gh:me/pack', mods: ['modrinth:sodium'] },
		});

		const { code, lines } = await said(() => hold({ positionals: ['mr:sodium'], flags: { instance: 'packed' } }));

		expect(code).toBe(1);
		expect(lines.join('\n')).toContain('ender add mr:sodium@0.6.0');
	});
});
