import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { syncInstance } from '../src/commands/mods';
import { undo } from '../src/commands/undo';
import * as instances from '../src/instance';
import { readHistory, recordSync } from '../src/instance/history';
import { restoredManifest } from '../src/instance/undo';
import { withFetch } from './fetch';

let home;
let previous;

beforeEach(async () => {
	home = await mkdtemp(join(tmpdir(), 'ender-undo-'));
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
	const real = console.log;
	const realError = console.error;
	const realWarn = console.warn;

	console.log = (...parts) => lines.push(parts.join(' '));
	console.error = (...parts) => lines.push(parts.join(' '));
	console.warn = (...parts) => lines.push(parts.join(' '));

	try {
		return { code: await work(), lines };
	} finally {
		console.log = real;
		console.error = realError;
		console.warn = realWarn;
	}
};

const url = name => ({ source: 'url', url: `https://example.com/${name}` });

/** The jars example.com serves, each its own name as its bytes. */
const online = requested => {
	const name = requested.split('/').at(-1);

	return requested.startsWith('https://example.com/') ? new Response(name) : undefined;
};

/** Nothing answers: every request fails as it does with no network. */
const offline = () => {
	throw new TypeError('Unable to connect');
};

const installed = async manifest => (await readdir(instances.modsDir(manifest))).filter(file => file.endsWith('.jar'));

/** An instance that had a.jar and lib.jar, then had a.jar moved to a2.jar. */
const changed = async () => {
	const manifest = await instances.create('survival', {
		loader: { type: 'vanilla' },
		mods: [url('a.jar'), url('lib.jar')],
	});

	await said(() =>
		withFetch(online, async () => {
			await syncInstance(manifest, {});
			manifest.mods = [url('a2.jar'), url('lib.jar')];
			await instances.write(manifest);
			await syncInstance(manifest, {});
		}),
	);

	return manifest;
};

describe('ender undo', () => {
	test('puts back the mods as they were before the newest change, offline, from the jars ender kept', async () => {
		const manifest = await changed();

		expect((await installed(manifest)).sort()).toEqual(['a2.jar', 'lib.jar']);

		const { code } = await said(() => withFetch(offline, () => undo({ positionals: ['survival'], flags: {} })));

		expect(code).toBe(0);
		expect((await installed(manifest)).sort()).toEqual(['a.jar', 'lib.jar']);
		expect(await Bun.file(join(instances.modsDir(manifest), 'a.jar')).text()).toBe('a.jar');
		expect((await instances.readLock('survival')).mods.map(mod => mod.filename).sort()).toEqual(['a.jar', 'lib.jar']);
		expect((await instances.read('survival')).mods).toEqual([url('a.jar'), url('lib.jar')]);
	});

	test('is a change of its own, so undoing it again puts back what was undone', async () => {
		const manifest = await changed();

		await said(() => withFetch(offline, () => undo({ positionals: ['survival'], flags: {} })));

		const history = await readHistory('survival');

		expect(history).toHaveLength(3);
		expect(history.at(-1)).toMatchObject({ cause: 'ender undo', added: [{ key: 'url:https://example.com/a.jar' }] });

		const { code } = await said(() => withFetch(offline, () => undo({ positionals: ['survival'], flags: {} })));

		expect(code).toBe(0);
		expect((await installed(manifest)).sort()).toEqual(['a2.jar', 'lib.jar']);
		expect((await instances.read('survival')).mods).toEqual([url('a2.jar'), url('lib.jar')]);
	});

	test('--to steps back past more than one change at once', async () => {
		const manifest = await changed();

		await said(() =>
			withFetch(online, async () => {
				manifest.mods = [url('a2.jar')];
				await instances.write(manifest);
				await syncInstance(manifest, {});
			}),
		);

		expect(await installed(manifest)).toEqual(['a2.jar']);

		const { code } = await said(() => withFetch(offline, () => undo({ positionals: ['survival'], flags: { to: 2 } })));

		expect(code).toBe(0);
		expect((await installed(manifest)).sort()).toEqual(['a.jar', 'lib.jar']);
	});

	test('--check says what it would do and changes nothing; --json says it for a program', async () => {
		const manifest = await changed();
		const { code, lines } = await said(() =>
			withFetch(offline, () => undo({ positionals: ['survival'], flags: { check: true, json: true } })),
		);

		expect(code).toBe(0);
		expect(JSON.parse(lines.join('\n'))).toMatchObject({
			instance: 'survival',
			applied: false,
			changes: {
				added: [{ key: 'url:https://example.com/a.jar' }],
				removed: [{ key: 'url:https://example.com/a2.jar' }],
				changed: [],
			},
			restoring: expect.arrayContaining([
				{ key: 'url:https://example.com/a.jar', version: 'url', from: 'kept' },
				{ key: 'url:https://example.com/lib.jar', version: 'url', from: 'installed' },
			]),
			missing: [],
		});
		expect((await installed(manifest)).sort()).toEqual(['a2.jar', 'lib.jar']);
		expect(await readHistory('survival')).toHaveLength(2);
	});

	test('says which jar it could not put back and why, fails, and installs the rest', async () => {
		const manifest = await changed();

		await rm(join(home, 'instances', 'survival', 'undo', 'jars'), { recursive: true });

		const { code, lines } = await said(() => withFetch(offline, () => undo({ positionals: ['survival'], flags: {} })));

		expect(code).toBe(1);
		expect(lines.join('\n')).toContain('a.jar');
		expect(lines.join('\n')).toContain('Unable to connect');
		expect(await installed(manifest)).toEqual(['lib.jar']);
		expect((await instances.readLock('survival')).mods.map(mod => mod.filename)).toEqual(['lib.jar']);
	});

	test('a change ender noted before it kept what undoing it takes is named, not guessed at', async () => {
		await instances.create('old', { loader: { type: 'vanilla' } });
		await recordSync('old', { mods: [] }, { mods: [{ key: 'modrinth:sodium', version: '0.6.0' }] });

		await expect(said(() => undo({ positionals: ['old'], flags: {} }))).rejects.toThrow('cannot be undone');
	});

	test("the first change ender saw only the end of is undone by its mods' keys", async () => {
		const manifest = await instances.create('survival', {
			loader: { type: 'vanilla' },
			mods: [url('a.jar'), url('lib.jar')],
		});

		await said(() =>
			withFetch(online, async () => {
				await syncInstance(manifest, {});
				await rm(join(home, 'instances', 'survival', 'undo', 'synced.json'));
				manifest.mods = [url('a2.jar'), url('lib.jar')];
				await instances.write(manifest);
				await syncInstance(manifest, {});
			}),
		);

		const { code } = await said(() => withFetch(offline, () => undo({ positionals: ['survival'], flags: {} })));

		expect(code).toBe(0);
		expect((await installed(manifest)).sort()).toEqual(['a.jar', 'lib.jar']);
		expect((await instances.read('survival')).mods.toSorted((x, y) => x.url.localeCompare(y.url))).toEqual([
			url('a.jar'),
			url('lib.jar'),
		]);
	});

	test('refuses while the instance is starting or open, naming it, and --check still answers', async () => {
		const manifest = await changed();

		await writeFile(
			join(home, 'instances', 'survival', 'running.json'),
			JSON.stringify({ pid: process.pid, at: Date.now() }),
		);

		await expect(said(() => withFetch(offline, () => undo({ positionals: ['survival'], flags: {} })))).rejects.toThrow(
			'survival is starting or open; close it before ender undo changes its mods',
		);
		expect((await installed(manifest)).sort()).toEqual(['a2.jar', 'lib.jar']);
		expect(await readHistory('survival')).toHaveLength(2);

		const { code } = await said(() =>
			withFetch(offline, () => undo({ positionals: ['survival'], flags: { check: true, json: true } })),
		);

		expect(code).toBe(0);
		expect(await Bun.file(join(home, 'instances', 'survival', 'running.json')).exists()).toBe(true);
	});

	test('with nothing recorded, says so', async () => {
		await instances.create('fresh', { loader: { type: 'vanilla' } });

		await expect(said(() => undo({ positionals: ['fresh'], flags: {} }))).rejects.toThrow('nothing to undo');
	});
});

describe('the manifest an undo writes', () => {
	test('is the one before the change, each declared mod pinned at the build put back so a sync keeps it', () => {
		const current = {
			name: 'survival',
			minecraft: '26.4',
			memory: 4096,
			mods: [{ source: 'modrinth', id: 'sodium' }],
		};
		const snapshot = {
			manifest: {
				minecraft: '26.3',
				loader: { type: 'fabric', version: '0.16.0' },
				mods: [
					{ source: 'modrinth', id: 'sodium' },
					{ source: 'modrinth', id: 'lithium', version: '0.14.0' },
					{ source: 'url', url: 'https://example.com/x.jar' },
				],
			},
		};
		const lock = [
			{ key: 'modrinth:sodium', version: '0.6.0', requested: true },
			{ key: 'modrinth:lithium', version: '0.14.0', requested: true },
			{ key: 'url:https://example.com/x.jar', version: 'url', requested: true },
			{ key: 'modrinth:fabric-api', version: '0.100.0', requested: false },
		];

		expect(restoredManifest(current, snapshot, lock)).toEqual({
			name: 'survival',
			minecraft: '26.3',
			loader: { type: 'fabric', version: '0.16.0' },
			memory: 4096,
			mods: [
				{ source: 'modrinth', id: 'sodium', version: '0.6.0' },
				{ source: 'modrinth', id: 'lithium', version: '0.14.0' },
				{ source: 'url', url: 'https://example.com/x.jar' },
			],
		});
	});
});
