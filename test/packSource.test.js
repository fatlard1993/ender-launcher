import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test';

import { withFetch } from './fetch';
import { zipped } from './jars';

let home;
let previousHome;

beforeAll(async () => {
	home = await mkdtemp(join(tmpdir(), 'ender-pack-source-'));
	previousHome = process.env.ENDER_HOME;
	process.env.ENDER_HOME = home;
});

afterAll(async () => {
	if (previousHome === undefined) delete process.env.ENDER_HOME;
	else process.env.ENDER_HOME = previousHome;
	await rm(home, { recursive: true, force: true });
});

describe('where a pack is read from again', () => {
	test('names a gist by its id, whichever of its links was given, so an update reads its newest revision', async () => {
		const { gistOf, sourceOf } = await import('../src/commands/packSource');
		const id = 'aa5e1f0c9b2d4e6f8a1b3c5d7e9f0a2b';

		for (const given of [
			`gist:${id}`,
			`gist:fatlard1993/${id}`,
			`https://gist.github.com/fatlard1993/${id}`,
			`https://gist.githubusercontent.com/fatlard1993/${id}/raw/0123abcd/ender.pack.json`,
		]) {
			expect(sourceOf(given)).toBe(`gist:${id}`);
		}

		expect(gistOf('https://example.invalid/pack.json')).toBeUndefined();
		expect(sourceOf('gh:me/pack')).toBe('gh:me/pack');
		expect(sourceOf('pack.json')).toBe(join(process.cwd(), 'pack.json'));
	});

	test('follows a CurseForge manifest kept in a repository, and imports a CurseForge zip once', async () => {
		const { follows } = await import('../src/commands/packSource');

		expect(follows('curseforge', 'gh:team/pack')).toBe(true);
		expect(follows('curseforge', '/home/me/pack.zip')).toBe(false);
		expect(follows('curseforge', 'https://example.invalid/pack.zip')).toBe(false);
		expect(follows('mrpack', 'gh:team/pack')).toBe(false);
		expect(follows('packwiz', '/home/me/pack.zip')).toBe(true);
	});
});

test("a gist is read with the sign-in GitHub's mods are read with, past the sixty reads an hour of none", async () => {
	const { fetchPack } = await import('../src/commands/packSource');
	const files = { 'ender.pack.json': { filename: 'ender.pack.json', content: '{}' } };
	const before = process.env.GITHUB_TOKEN;

	process.env.GITHUB_TOKEN = 'signed-in';

	try {
		await withFetch(
			() => Response.json({ files }),
			async asked => {
				await fetchPack(`gist:${'c'.repeat(32)}`);

				expect(asked[0].headers.authorization).toBe('Bearer signed-in');
			},
		);
	} finally {
		if (before === undefined) delete process.env.GITHUB_TOKEN;
		else process.env.GITHUB_TOKEN = before;
	}
});

describe('updating from a pack', () => {
	const write = async (path, pack) => Bun.write(path, JSON.stringify(pack));

	test('takes what the pack names now as it pins it, drops what it dropped, and keeps what was added beside it', async () => {
		const { refreshFromPack } = await import('../src/commands/packSource');
		const file = join(home, 'ender.pack.json');
		const manifest = {
			name: 'family',
			type: 'client',
			minecraft: '1.21.1',
			loader: { type: 'vanilla' },
			gameDir: join(home, 'game'),
			mods: [
				{ source: 'github', id: 'a/one' },
				{ source: 'github', id: 'a/two', version: '1.0' },
				{ source: 'github', id: 'me/mine' },
				{ source: 'github', id: 'me/extra' },
			],
			pack: { source: file, mods: ['github:a/one', 'github:a/two'] },
		};

		await write(file, {
			minecraft: '1.21.1',
			loader: 'vanilla',
			mods: [{ spec: 'gh:a/two', version: '2.0' }, 'gh:a/three', 'gh:me/mine'],
		});

		expect(await refreshFromPack(manifest, {})).toEqual({
			added: ['github:a/three', 'github:me/mine'],
			dropped: ['github:a/one'],
		});
		expect(manifest.mods).toEqual([
			{ source: 'github', id: 'a/two', version: '2.0' },
			{ source: 'github', id: 'a/three' },
			{ source: 'github', id: 'me/mine' },
			{ source: 'github', id: 'me/extra' },
		]);
		expect(manifest.pack.mods).toEqual(['github:a/two', 'github:a/three', 'github:me/mine']);

		await write(file, { minecraft: '1.21.4', loader: 'vanilla', mods: ['gh:a/two'] });

		const moved = await refreshFromPack(manifest, {});

		expect(moved.moved).toBe('Minecraft 1.21.4, vanilla');
		expect(manifest.minecraft).toBe('1.21.4');
	});

	test("keeps a player's own changes over the pack through its updates: a mod dropped stays out, a version pinned holds", async () => {
		const { refreshFromPack } = await import('../src/commands/packSource');
		const { changeOver, dropFrom } = await import('../src/commands/mods');
		const file = join(home, 'own.pack.json');
		const manifest = {
			name: 'own',
			type: 'client',
			minecraft: '1.21.1',
			loader: { type: 'vanilla' },
			gameDir: join(home, 'own'),
			mods: [],
			pack: { source: file, mods: [] },
		};

		await write(file, {
			minecraft: '1.21.1',
			loader: 'vanilla',
			mods: ['gh:a/heavy', { spec: 'mr:sodium', version: '0.6.1' }, 'gh:a/kept'],
		});
		await refreshFromPack(manifest, {});

		expect(changeOver(manifest, { source: 'modrinth', id: 'sodium', version: '0.6.0' })).toBe(
			"modrinth:sodium pinned at 0.6.0 over the pack's 0.6.1, through its updates",
		);

		expect(dropFrom(manifest, [manifest.mods.find(entry => entry.id === 'a/heavy')])).toHaveLength(1);

		await write(file, {
			minecraft: '1.21.1',
			loader: 'vanilla',
			mods: ['gh:a/heavy', { spec: 'mr:sodium', version: '0.6.2' }, 'gh:a/kept'],
		});
		await refreshFromPack(manifest, {});

		expect(manifest.mods).toEqual([
			{ source: 'modrinth', id: 'sodium', version: '0.6.0' },
			{ source: 'github', id: 'a/kept' },
		]);
		expect(manifest.pack.own.pinned['modrinth:sodium']).toEqual({ version: '0.6.0', pack: '0.6.2' });
		expect(manifest.pack.mods).toContain('github:a/heavy');

		expect(changeOver(manifest, { source: 'modrinth', id: 'sodium' })).toBe(
			"modrinth:sodium follows the pack's 0.6.2 again",
		);
		expect(changeOver(manifest, { source: 'github', id: 'a/heavy' })).toBe(
			'github:a/heavy is back, as the pack has it',
		);
		expect(manifest.pack.own).toBeUndefined();
		expect(manifest.mods.map(entry => [entry.id, entry.version])).toEqual([
			['sodium', '0.6.2'],
			['a/kept', undefined],
			['a/heavy', undefined],
		]);
		expect(changeOver(manifest, { source: 'github', id: 'a/kept' })).toBeUndefined();
	});

	test('previews what an update would change without changing the instance, and a player who reviews takes it or not', async () => {
		const { previewUpdate, reviewUpdate, UPDATE_WAITING } = await import('../src/commands/mods');
		const instances = await import('../src/instance');
		const file = join(home, 'review.pack.json');
		const manifest = {
			name: 'review',
			type: 'client',
			minecraft: '1.21.1',
			loader: { type: 'vanilla' },
			gameDir: join(home, 'review'),
			mods: [{ source: 'modrinth', id: 'sodium' }],
			pack: { source: file, mods: ['modrinth:sodium'] },
		};
		const resolve = async entries =>
			entries.map(entry => ({ key: `${entry.source}:${entry.id}`, version: entry.id === 'sodium' ? '0.6.2' : '1.0' }));

		await instances.write(manifest);
		await instances.writeLock('review', { mods: [{ key: 'modrinth:sodium', version: '0.6.1' }] });
		await write(file, { minecraft: '1.21.1', loader: 'vanilla', mods: ['mr:sodium', 'gh:a/new'] });

		const preview = await previewUpdate(manifest, {}, { resolve });

		expect(preview.changes).toEqual({
			added: [{ key: 'github:a/new', version: '1.0' }],
			removed: [],
			changed: [{ key: 'modrinth:sodium', from: '0.6.1', to: '0.6.2' }],
		});
		expect(manifest.mods).toEqual([{ source: 'modrinth', id: 'sodium' }]);
		expect((await instances.read('review')).pack.mods).toEqual(['modrinth:sodium']);

		const said = [];
		const log = spyOn(console, 'log').mockImplementation((...parts) => said.push(parts.join(' ')));

		try {
			expect(await reviewUpdate(manifest, {}, { resolve, interactive: true, ask: async () => '' })).toBe(true);
			expect(await reviewUpdate(manifest, {}, { resolve, interactive: true, ask: async () => 'n' })).toBe(false);
			expect(await reviewUpdate(manifest, {}, { resolve, interactive: false })).toBe(false);
		} finally {
			log.mockRestore();
		}

		expect(said.join('\n')).toContain('~ modrinth:sodium 0.6.1 -> 0.6.2');
		expect(said.join('\n')).toContain(`${UPDATE_WAITING}: "ender launch review --update --reviewed" takes it`);

		const { waitingChanges } = await import('../src/review');

		expect(waitingChanges(said.join('\n').split('\n'), 'review')).toEqual([
			'~ modrinth:sodium 0.6.1 -> 0.6.2',
			'+ github:a/new 1.0',
		]);
		expect(waitingChanges(['Launching review as Chase'], 'review')).toBeUndefined();
		expect(await Bun.file(join(import.meta.dir, '../src/review.js')).text()).not.toContain('import ');
	});

	test('lets go of a change to a mod the pack no longer has, and says so', async () => {
		const { refreshFromPack } = await import('../src/commands/packSource');
		const file = join(home, 'gone.pack.json');
		const manifest = {
			name: 'gone',
			type: 'client',
			minecraft: '1.21.1',
			loader: { type: 'vanilla' },
			gameDir: join(home, 'gone'),
			mods: [{ source: 'github', id: 'a/kept' }],
			pack: {
				source: file,
				mods: ['github:a/kept', 'github:a/old'],
				own: { dropped: [{ source: 'github', id: 'a/old' }], pinned: {} },
			},
		};

		await write(file, { minecraft: '1.21.1', loader: 'vanilla', mods: ['gh:a/kept'] });

		expect((await refreshFromPack(manifest, {})).letGo).toEqual(['github:a/old']);
		expect(manifest.pack.own).toBeUndefined();
	});

	test('a server that sleeps takes what was released since it last started, though the same ender starts it each time', async () => {
		const { updateBeforeStart } = await import('../src/commands/mods');
		const { record } = await import('../src/mods/catalog');
		const mods = await import('../src/mods');
		const instances = await import('../src/instance');
		const index = join(home, 'index');
		const manifest = {
			name: 'sleepy',
			type: 'server',
			minecraft: '26.4',
			loader: { type: 'fabric', version: '0.20.1' },
			gameDir: join(home, 'sleepy'),
			mods: [],
		};
		const releases = tag => write(join(index, 'mods/a/one.json'), { releases: [{ tag }] });
		const found = [];
		const sync = spyOn(mods, 'syncMods').mockImplementation(async () => {
			found.push((await record('a/one', { index })).releases[0].tag);

			return { lock: { mods: [] }, resolved: [], removed: [], unmanaged: [], failures: [] };
		});
		const log = spyOn(console, 'log').mockImplementation(() => {});

		try {
			await instances.write(manifest);
			await releases('1.0');
			await updateBeforeStart(manifest, {}, {});
			await releases('1.1');
			await updateBeforeStart(manifest, {}, {});
		} finally {
			sync.mockRestore();
			log.mockRestore();
		}

		expect(found).toEqual(['1.0', '1.1']);
	});

	describe('starting while the pack cannot be read', () => {
		const refused = () => Response.json({ message: 'API rate limit exceeded' }, { status: 403 });
		const start = async (name, { pack = {}, settings = {}, answer = refused, failures = [] } = {}) => {
			const { updateBeforeStart } = await import('../src/commands/mods');
			const mods = await import('../src/mods');
			const instances = await import('../src/instance');
			const manifest = {
				name,
				type: 'client',
				minecraft: '26.4',
				loader: { type: 'fabric', version: '0.20.1' },
				gameDir: join(home, name),
				mods: [
					{ source: 'github', id: 'a/one' },
					{ source: 'github', id: 'me/mine' },
				],
				pack: { source: `gist:${'a'.repeat(32)}`, mods: ['github:a/one'], ...pack },
			};
			const synced = [];
			const said = [];
			const sync = spyOn(mods, 'syncMods').mockImplementation(async ({ entries }) => {
				synced.push(entries.map(mod => mod.id));

				return { lock: { mods: [] }, resolved: [], removed: [], unmanaged: [], failures };
			});
			const resolved = spyOn(mods, 'resolveAll').mockImplementation(async () => []);
			const log = spyOn(console, 'log').mockImplementation(() => {});
			const warned = spyOn(console, 'warn').mockImplementation(line => said.push(line));

			try {
				await instances.write(manifest);

				const missed = await withFetch(answer, () => updateBeforeStart(manifest, settings, {}));

				return { missed, synced, said, after: await instances.read(name) };
			} finally {
				for (const spy of [sync, resolved, log, warned]) spy.mockRestore();
			}
		};

		test('updates the mods the pack named last time, and those beside it, and answers what it missed', async () => {
			const { missed, synced, said, after } = await start('refused');

			expect(synced).toEqual([['a/one', 'me/mine']]);
			expect(missed).toMatch(/^The pack could not be read \(.*403/);
			expect(said.join()).toContain('updating the mods it named last time');
			expect(after.pack.mods).toEqual(['github:a/one']);
		});

		test('says both when a mod could not update either', async () => {
			const { missed } = await start('both', { failures: [{ resolution: { key: 'github:a/one' }, error: new Error('gone') }] });

			expect(missed).toMatch(/^The pack could not be read \(.*\), and 1 mod did not update$/);
		});

		test('leaves an instance that never read its pack alone, which would lose its mods', async () => {
			const { missed, synced } = await start('unread', { pack: { mods: [] } });

			expect(synced).toEqual([]);
			expect(missed).toMatch(/^The update did not run/);
		});

		test('does not take a pack that was read and is broken for one that could not be', async () => {
			const files = { 'ender.pack.json': { filename: 'ender.pack.json', content: '{ "mods": 3' } };
			const { missed, synced } = await start('broken', {
				answer: () => Response.json({ files, history: [{ version: 'b'.repeat(40) }] }),
			});

			expect(synced).toEqual([]);
			expect(missed).toMatch(/^The update did not run/);
		});

		test('the notice of the game opening says it, as nothing else does from a desktop button', async () => {
			const { openingNotice } = await import('../src/launch');

			expect(openingNotice({ quickPlay: {} })).toBe('Minecraft is loading');
			expect(openingNotice({ quickPlay: {}, missedUpdate: 'The pack could not be read (403)' })).toBe(
				'Minecraft is loading. The pack could not be read (403)',
			);
		});

		test('an update asked for by itself fails, rather than pass for the newest list', async () => {
			const { updateInstance } = await import('../src/commands/mods');
			const manifest = { name: 'asked', mods: [], pack: { source: `gist:${'a'.repeat(32)}`, mods: ['github:a/one'] } };

			await expect(withFetch(refused, () => updateInstance(manifest, {}))).rejects.toThrow('403');
		});
	});

	test('a pack that moves the instance, whose mods then cannot move with it, leaves it on the version its mods are for', async () => {
		const { updateInstance } = await import('../src/commands/mods');
		const mods = await import('../src/mods');
		const instances = await import('../src/instance');
		const file = join(home, 'moving.pack.json');
		const manifest = {
			name: 'moving',
			type: 'client',
			minecraft: '26.3',
			loader: { type: 'fabric', version: '0.20.1' },
			gameDir: join(home, 'moving'),
			mods: [{ source: 'modrinth', id: 'ferrite-core' }],
			pack: { source: file, mods: ['modrinth:ferrite-core'] },
		};

		await write(file, { minecraft: '26.4', loader: 'fabric', loaderVersion: '0.20.1', mods: ['mr:ferrite-core'] });
		await instances.write(manifest);

		const sync = spyOn(mods, 'syncMods').mockImplementation(async () => {
			throw new Error('modrinth:ferrite-core has no build for Minecraft 26.4');
		});

		try {
			await expect(updateInstance(manifest, {})).rejects.toThrow(
				'modrinth:ferrite-core has no build for Minecraft 26.4; moving stays on Minecraft 26.3 until its mods can move to Minecraft 26.4',
			);
			expect(manifest.minecraft).toBe('26.3');
			expect((await instances.read('moving')).minecraft).toBe('26.3');

			// Once they can, it moves
			sync.mockImplementation(async () => ({
				lock: { mods: [] },
				resolved: [],
				removed: [],
				unmanaged: [],
				failures: [],
			}));
			await updateInstance(manifest, {});
			expect((await instances.read('moving')).minecraft).toBe('26.4');
		} finally {
			sync.mockRestore();
		}
	});

	test("moves to a loader the pack pins, follows its memory until a player sets their own, and keeps a player's choices", async () => {
		const { refreshFromPack } = await import('../src/commands/packSource');
		const file = join(home, 'pinned.pack.json');
		const manifest = {
			name: 'pinned',
			type: 'client',
			minecraft: '1.21.1',
			loader: { type: 'fabric', version: '0.16.0' },
			mods: [{ source: 'modrinth', id: 'zoom', optional: true }],
			chosen: [],
			pack: { source: file, mods: ['modrinth:zoom'], memory: 4096 },
			memory: { min: 512, max: 4096 },
		};

		await write(file, {
			minecraft: '1.21.1',
			loader: 'fabric',
			loaderVersion: '0.16.9',
			memory: 6144,
			version: '2.0',
			author: 'Ada',
			mods: [
				{ spec: 'mr:zoom', optional: true, default: true },
				{ spec: 'mr:minimap', optional: true, default: true },
			],
			resourcepacks: ['mr:faithful-32x'],
		});

		const changes = await refreshFromPack(manifest, {});

		expect(changes.moved).toBe('fabric 0.16.9');
		expect(manifest.loader).toEqual({ type: 'fabric', version: '0.16.9' });
		expect(manifest.memory).toEqual({ min: 512, max: 6144 });
		// zoom was offered before and left off by the player; minimap is new, and on by the pack's default
		expect(manifest.chosen).toEqual(['modrinth:minimap']);
		expect(manifest.resourcepacks).toEqual([{ source: 'modrinth', id: 'faithful-32x' }]);
		expect(manifest.pack).toMatchObject({ version: '2.0', author: 'Ada', memory: 6144 });

		manifest.memory = { min: 512, max: 8192 };
		await write(file, { minecraft: '1.21.1', loader: 'fabric', loaderVersion: '0.16.9', memory: 3072, mods: [] });
		await refreshFromPack(manifest, {});

		expect(manifest.memory).toEqual({ min: 512, max: 8192 });
		expect(manifest.pack).not.toHaveProperty('version');
	});

	test('follows a packwiz pack as it follows an ender pack: its mods, its loader version and its files', async () => {
		const { refreshFromPack } = await import('../src/commands/packSource');
		const packwiz = async (name, { fabric, mods, options }) => {
			const staging = join(home, name);

			await mkdir(join(staging, 'mods'), { recursive: true });
			await mkdir(join(staging, 'config'), { recursive: true });
			await writeFile(
				join(staging, 'pack.toml'),
				`name = "Wiz"\nversion = "${fabric}"\n[index]\nfile = "index.toml"\n[versions]\nminecraft = "1.21.1"\nfabric = "${fabric}"\n`,
			);
			await writeFile(
				join(staging, 'index.toml'),
				mods.map(mod => `[[files]]\nfile = "mods/${mod}.pw.toml"\nmetafile = true\n`).join(''),
			);

			for (const mod of mods) {
				await writeFile(
					join(staging, 'mods', `${mod}.pw.toml`),
					`name = "${mod}"\n[update.modrinth]\nmod-id = "${mod}"\nversion = "1"\n`,
				);
			}

			await writeFile(join(staging, 'config', 'options.json'), options);

			const archive = join(home, `${name}.zip`);

			await zipped(staging, archive);

			return archive;
		};
		const file = join(home, 'wiz.zip');
		const manifest = {
			name: 'wiz',
			type: 'client',
			minecraft: '1.21.1',
			loader: { type: 'fabric', version: '0.16.0' },
			gameDir: join(home, 'wiz-game'),
			mods: [{ source: 'modrinth', id: 'sodium', version: '1' }],
			pack: { source: file, mods: ['modrinth:sodium'] },
		};

		await Bun.write(
			file,
			Bun.file(await packwiz('wiz-1', { fabric: '0.16.9', mods: ['sodium', 'lithium'], options: 'two' })),
		);

		const changes = await refreshFromPack(manifest, {});

		expect(changes.added).toEqual(['modrinth:lithium']);
		expect(changes.moved).toBe('fabric 0.16.9');
		expect(changes.files.written).toEqual(['config/options.json']);
		expect(manifest.pack).toMatchObject({
			source: file,
			mods: ['modrinth:sodium', 'modrinth:lithium'],
			version: '0.16.9',
		});
	});

	test('follows a CurseForge instance kept in a repository as it follows a packwiz pack: its mods, its loader version and its files', async () => {
		const { refreshFromPack } = await import('../src/commands/packSource');
		const curseforge = async (name, { fabric, mods, options }) => {
			const staging = join(home, name);
			const root = join(staging, 'Pack-main');

			await mkdir(join(root, 'config'), { recursive: true });
			await writeFile(
				join(root, 'minecraftinstance.json'),
				JSON.stringify({
					name: 'Forged',
					gameVersion: '1.20.1',
					baseModLoader: { type: 4, forgeVersion: fabric },
					installedAddons: mods.map(([addonID, fileID]) => ({
						addonID,
						categoryClassID: 6,
						installedFile: { id: fileID, hashes: [] },
					})),
				}),
			);
			await writeFile(join(root, 'config', 'options.json'), options);

			const archive = join(home, `${name}.zip`);

			await zipped(staging, archive);

			return archive;
		};
		const file = join(home, 'forged.zip');
		const manifest = {
			name: 'forged',
			type: 'client',
			minecraft: '1.20.1',
			loader: { type: 'fabric', version: '0.15.0' },
			gameDir: join(home, 'forged-game'),
			mods: [{ source: 'curseforge', id: '238222', version: '4712866' }],
			pack: { source: file, mods: ['curseforge:238222'] },
		};

		await Bun.write(
			file,
			Bun.file(
				await curseforge('forged-1', {
					fabric: '0.16.0',
					mods: [
						[238222, 4712866],
						[790626, 5676012],
					],
					options: 'two',
				}),
			),
		);

		const changes = await refreshFromPack(manifest, {});

		expect(changes.added).toEqual(['curseforge:790626']);
		expect(changes.moved).toBe('fabric 0.16.0');
		expect(changes.files.written).toEqual(['config/options.json']);
		expect(manifest.pack).toMatchObject({ source: file, mods: ['curseforge:238222', 'curseforge:790626'] });
	});

	test("following a pack gives an instance's own choices way to the pack's, unless kept, and following it again changes nothing", async () => {
		const { startFollowing } = await import('../src/commands/mods');
		const own = () => ({
			mods: [
				{ source: 'gradle', path: '/src/pandorical' },
				{ source: 'modrinth', id: 'sodium' },
			],
		});
		const manifest = own();

		expect(startFollowing(manifest, 'gist:abc')).toEqual(['gradle:/src/pandorical', 'modrinth:sodium']);
		expect(manifest).toEqual({ mods: [], pack: { source: 'gist:abc', mods: [] } });

		manifest.mods = [{ source: 'github', id: 'fatlard1993/pandorical' }];
		manifest.pack.mods = ['github:fatlard1993/pandorical'];

		expect(startFollowing(manifest, 'gist:abc')).toEqual([]);
		expect(manifest.mods).toHaveLength(1);

		const kept = own();

		expect(startFollowing(kept, 'gist:abc', { keep: true })).toEqual([]);
		expect(kept.mods).toHaveLength(2);
	});

	test("releases the pins set beside a pack on update, never the pack's own", async () => {
		const { releasePins } = await import('../src/commands/mods');
		const { mods, unpinned } = releasePins({
			mods: [
				{ source: 'github', id: 'a/two', version: '2.0' },
				{ source: 'github', id: 'me/extra', version: '0.3' },
			],
			pack: { mods: ['github:a/two'] },
		});

		expect(unpinned).toBe(1);
		expect(mods).toEqual([
			{ source: 'github', id: 'a/two', version: '2.0' },
			{ source: 'github', id: 'me/extra' },
		]);
	});

	test("says an update that only took the pack's new list did something", async () => {
		const { updatedLine } = await import('../src/commands/mods');

		expect(updatedLine({ changed: [], current: true })).toBe('Everything was already current');
		expect(updatedLine({ changed: [], current: false })).toBe("Updated to the pack's newest list");
		expect(updatedLine({ changed: [{}, {}], current: false })).toBe('2 mods updated');
	});
});

describe('a packwiz pack by its pack.toml link', () => {
	const sha256 = text => new Bun.CryptoHasher('sha256').update(text).digest('hex');
	const served = files => async address => {
		const path = new URL(address).pathname.replace('/pack/', '');

		if (!(path in files)) throw Object.assign(new Error(`404 ${path}`), { status: 404 });

		return new TextEncoder().encode(files[path]);
	};
	const site = ({ mod = 'name = "Sodium"\n[update.modrinth]\nmod-id = "AANobbMI"\nversion = "1"\n', listed } = {}) => {
		const files = {
			'mods/sodium.pw.toml': mod,
			'config/sodium.json': '{"a":1}',
		};
		const index = (listed ?? Object.keys(files))
			.map(
				path =>
					`[[files]]\nfile = "${path}"\nhash = "${sha256(files[path] ?? '')}"\n${path.endsWith('.pw.toml') ? 'metafile = true\n' : ''}`,
			)
			.join('');

		return {
			...files,
			'index.toml': `hash-format = "sha256"\n${index}`,
			'pack.toml': `name = "Wiz"\n[index]\nfile = "index.toml"\nhash-format = "sha256"\nhash = "${sha256(`hash-format = "sha256"\n${index}`)}"\n[versions]\nminecraft = "1.21.1"\nfabric = "0.16.9"\n`,
		};
	};

	test('is read as packwiz-installer reads it, each file checked by its hash, into a pack import reads', async () => {
		const { packwizFromLink } = await import('../src/commands/packSource');
		const { readPack } = await import('../src/instance/pack');
		const path = await packwizFromLink('https://example.com/pack/pack.toml', { fetchBytes: served(site()) });
		const pack = await readPack(path, {});

		expect(pack.kind).toBe('packwiz');
		expect(pack.manifest.mods).toEqual([{ source: 'modrinth', id: 'AANobbMI', version: '1' }]);
		expect(pack.manifest.loader).toEqual({ type: 'fabric', version: '0.16.9' });
	});

	test('refuses a file that is not what the pack records, and a path that climbs out of the pack', async () => {
		const { packwizFromLink } = await import('../src/commands/packSource');
		const tampered = site();

		tampered['config/sodium.json'] = '{"a":2}';
		await expect(
			packwizFromLink('https://example.com/pack/pack.toml', { fetchBytes: served(tampered) }),
		).rejects.toThrow('config/sodium.json is not the file the pack records');

		await expect(
			packwizFromLink('https://example.com/pack/pack.toml', {
				fetchBytes: served(site({ listed: ['mods/sodium.pw.toml', '../secret.toml'] })),
			}),
		).rejects.toThrow('outside it');
	});
});

describe("a gist pack's versions", () => {
	test('says in a line what a version changed: what it added, dropped, pinned and moved, a few names of each', async () => {
		const { changesBetween, changesLine } = await import('../src/instance/packChanges');
		const changes = changesBetween(
			[['a'], ['b', '1'], ['c', '1'], ['d'], ['e'], ['f'], ['g'], ['h']],
			[['a', '2'], ['b', '1'], ['c'], ['n1'], ['n2'], ['n3'], ['n4'], ['n5']],
		);

		expect(changesLine(changes)).toBe(
			'adds n1, n2, n3, n4 and 1 more; drops d, e, f, g and 1 more; pins a at 2; unpins c',
		);
		expect(changesLine(changesBetween([['a', '1']], [['a', '2']]))).toBe('moves a from 1 to 2');
		expect(changesLine(changesBetween([['a']], [['a']]))).toBe('the same mods as the version before');
	});

	test('lists its revisions newest first with what each plays on, reading each revision once', async () => {
		const { gistRevisions } = await import('../src/commands/packSource');
		const cache = await mkdtemp(join(tmpdir(), 'ender-revisions-'));
		const files = {
			bbbbbbb: { minecraft: '26.4', loader: 'fabric', version: '3', mods: ['a', { spec: 'b', version: '2' }, 'c'] },
			aaaaaaa: { minecraft: '26.3', loader: 'fabric', mods: ['a', 'b@1', 'gone'] },
		};
		const read = [];
		const ask = async () => ({
			owner: { login: 'someone' },
			files: { 'ender.pack.json': { filename: 'ender.pack.json' } },
			history: [
				{ version: 'bbbbbbb', committed_at: '2026-12-08T10:00:00Z' },
				{ version: 'aaaaaaa', committed_at: '2026-11-01T10:00:00Z' },
				{ version: 'ccccccc', committed_at: '2026-10-01T10:00:00Z' },
			],
		});
		const text = async url => {
			read.push(url);
			const revision = url.split('/').at(-2);

			if (!files[revision]) throw new Error('404');

			return JSON.stringify(files[revision]);
		};

		try {
			const listed = await gistRevisions('feed', { ask, text, cache });

			expect(listed).toEqual([
				{
					revision: 'bbbbbbb',
					at: '2026-12-08T10:00:00Z',
					version: '3',
					minecraft: '26.4',
					loader: 'fabric',
					mods: 3,
					changes: { added: ['c'], dropped: ['gone'], changed: [{ key: 'b', from: '1', to: '2' }] },
				},
				{ revision: 'aaaaaaa', at: '2026-11-01T10:00:00Z', minecraft: '26.3', loader: 'fabric', mods: 3 },
				{ revision: 'ccccccc', at: '2026-10-01T10:00:00Z', unreadable: true },
			]);
			expect(read).toContain('https://gist.githubusercontent.com/someone/feed/raw/aaaaaaa/ender.pack.json');

			read.length = 0;
			expect(await gistRevisions('feed', { ask, text, cache })).toEqual(listed);
			expect(read).toEqual(['https://gist.githubusercontent.com/someone/feed/raw/ccccccc/ender.pack.json']);
		} finally {
			await rm(cache, { recursive: true, force: true });
		}
	});

	test("a repository pack's versions are the commits that changed its pack file, whichever kind it is", async () => {
		const { repositoryRevisions } = await import('../src/commands/packSource');
		const cache = await mkdtemp(join(tmpdir(), 'ender-revisions-'));
		const files = {
			'HEAD/pack.toml': '',
			'bbbbbbb/pack.toml': 'name = "p"\nversion = "2.0"\n[versions]\nminecraft = "26.4"\nfabric = "0.20.1"\n',
			'aaaaaaa/pack.toml': 'name = "p"\nversion = "1.0"\n[versions]\nminecraft = "26.3"\n',
		};
		const asked = [];
		const ask = async url => {
			asked.push(url);

			return [
				{ sha: 'bbbbbbb', commit: { committer: { date: '2026-12-08T10:00:00Z' } } },
				{ sha: 'aaaaaaa', commit: { committer: { date: '2026-11-01T10:00:00Z' } } },
			];
		};
		const text = async url => {
			const key = url.replace('https://raw.githubusercontent.com/owner/pack/', '');

			if (!(key in files)) throw new Error('404');

			return files[key];
		};

		try {
			expect(await repositoryRevisions('owner/pack', { ask, text, cache })).toEqual([
				{ revision: 'bbbbbbb', at: '2026-12-08T10:00:00Z', version: '2.0', minecraft: '26.4' },
				{ revision: 'aaaaaaa', at: '2026-11-01T10:00:00Z', version: '1.0', minecraft: '26.3' },
			]);
			expect(asked).toEqual(['https://api.github.com/repos/owner/pack/commits?path=pack.toml&per_page=30']);
			await expect(
				repositoryRevisions('owner/released', { ask, text: async () => Promise.reject(new Error('404')), cache }),
			).rejects.toThrow('a pack it releases as a .mrpack keeps no versions ender can hold');
		} finally {
			await rm(cache, { recursive: true, force: true });
		}
	});
});
