import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';

import { clone } from '../src/commands/instances';
import { packFrom } from '../src/instance/enderPack';
import { TAG, writeNbt } from '../src/instance/nbt';
import { worldNamed } from '../src/instance/worlds';
import * as kept from '../src/commands/kept';
import * as instances from '../src/instance';
import { paths } from '../src/paths';
import { rawZip } from './jars';

let home;
let previous;

beforeEach(async () => {
	home = await mkdtemp(join(tmpdir(), 'ender-instances-'));
	previous = process.env.ENDER_HOME;
	process.env.ENDER_HOME = home;
});

afterEach(async () => {
	if (previous === undefined) delete process.env.ENDER_HOME;
	else process.env.ENDER_HOME = previous;

	await rm(home, { recursive: true, force: true });
});

const quietly = async work => {
	const real = console.log;

	console.log = () => {};

	try {
		return await work();
	} finally {
		console.log = real;
	}
};

describe('instance names', () => {
	test('are a folder under the instances, and never a path or a flag', async () => {
		for (const name of ['--purge', '-y', '../escape', '.hidden', 'my pack', '']) {
			await expect(instances.create(name)).rejects.toThrow('cannot name an instance');
		}

		expect((await instances.create('family_1.2-b')).name).toBe('family_1.2-b');
	});

	test('a pack names one by what it is called, made into a name an instance takes', () => {
		expect(instances.instanceNameOf('My Pack!')).toBe('my-pack');
		expect(instances.instanceNameOf('../../../x')).toBe('x');
		expect(instances.instanceNameOf('--purge')).toBe('purge');
		expect(instances.instanceNameOf('   ')).toBe('pack');
	});
});

describe('deleting an instance', () => {
	test('keeps its game directory aside, worlds included, unless purged', async () => {
		const { gameDir } = await instances.create('family');

		await mkdir(join(gameDir, 'saves', 'Our World'), { recursive: true });

		const { kept } = await instances.remove('family');

		expect(kept).toStartWith(paths.kept);
		expect(await readdir(join(kept, 'saves'))).toEqual(['Our World']);
		expect(await instances.exists('family')).toBe(false);

		await instances.create('gone');

		expect((await instances.remove('gone', { purgeGameDir: true })).kept).toBeUndefined();
		expect(await readdir(paths.kept)).toHaveLength(1);

		await instances.create('family');

		expect((await instances.remove('family')).kept).not.toBe(kept);
		expect(await readdir(paths.kept)).toHaveLength(2);
	});

	test('leaves a game directory outside the instance where it is', async () => {
		const outside = join(home, 'elsewhere');

		await instances.create('shared', { gameDir: outside });

		expect((await instances.remove('shared')).kept).toBeUndefined();
		expect(await readdir(outside)).toEqual(['mods']);
	});
});

test('a clone publishes to a gist of its own, not to the one its original follows', async () => {
	await instances.create('original', { gist: 'abc' });
	await quietly(() => clone({ positionals: ['original', 'copy'], flags: {} }));

	expect((await instances.read('copy')).gist).toBeUndefined();
});

describe('what deleting kept', () => {
	const printed = async (run, args) => {
		const lines = [];
		const real = console.log;

		console.log = (...parts) => lines.push(parts.join(' '));

		try {
			await run(args);
		} finally {
			console.log = real;
		}

		return lines;
	};

	test('is listed by folder, and removed only when asked twice, or every one with --all', async () => {
		for (const name of ['one', 'two']) {
			await instances.create(name);
			await instances.remove(name);
		}

		const folders = await printed(kept.list, { flags: { names: true } });

		expect(folders).toHaveLength(2);
		expect(folders[0]).toStartWith('one-');
		expect(await quietly(() => kept.remove({ positionals: [folders[0]], flags: {} }))).toBe(1);
		expect(await kept.keptFolders()).toHaveLength(2);
		await quietly(() => kept.remove({ positionals: [folders[0]], flags: { yes: true } }));
		expect(await kept.keptFolders()).toEqual([folders[1]]);
		await expect(kept.remove({ positionals: ['nothing-such'], flags: { yes: true } })).rejects.toThrow(
			'Nothing kept as',
		);
		await quietly(() => kept.remove({ positionals: [], flags: { all: true, yes: true } }));
		expect(await kept.keptFolders()).toEqual([]);
	});
});

describe('an instance from ender 0.3', () => {
	// instance.json and its lock as 0.3 wrote them: no format, and none of the fields added since
	const made = async (name, extra = {}) => {
		const directory = join(home, 'instances', name);

		await mkdir(join(directory, 'game', 'mods'), { recursive: true });
		await writeFile(
			join(directory, 'instance.json'),
			JSON.stringify({
				name,
				type: 'client',
				minecraft: '1.21.1',
				loader: { type: 'fabric', version: '0.16.9' },
				gameDir: join(directory, 'game'),
				memory: { min: 512, max: 6144 },
				jvmArgs: [],
				env: {},
				mods: [
					{ source: 'modrinth', id: 'sodium' },
					{ source: 'github', id: 'fatlard1993/big-boats' },
				],
				...extra,
			}),
		);
		await writeFile(
			join(directory, 'instance.lock.json'),
			JSON.stringify({
				mods: [
					{
						key: 'modrinth:sodium',
						source: 'modrinth',
						id: 'sodium',
						name: 'Sodium',
						version: '0.6.0',
						filename: 'sodium.jar',
						url: 'https://cdn.modrinth.com/sodium.jar',
						checksum: { algo: 'sha1', value: 'a' },
						requested: true,
					},
				],
			}),
		);
	};

	test('is read, listed and exported as it was, and names its format once it is written again', async () => {
		await made('old');

		const manifest = await instances.read('old');

		expect(manifest).toMatchObject({ format: 1, minecraft: '1.21.1', memory: { min: 512, max: 6144 } });
		expect(manifest.mods).toHaveLength(2);
		expect((await instances.list()).map(({ name }) => name)).toEqual(['old']);
		expect((await instances.readLock('old')).mods[0].filename).toBe('sodium.jar');
		expect(packFrom(manifest).pack).toMatchObject({ format: 1, minecraft: '1.21.1', loader: 'fabric' });

		await instances.write({ ...manifest, memory: { min: 512, max: 8192 } });

		expect(await Bun.file(join(home, 'instances', 'old', 'instance.json')).json()).toMatchObject({
			format: 1,
			loader: { type: 'fabric', version: '0.16.9' },
			memory: { min: 512, max: 8192 },
		});
	});

	test('one a newer ender wrote is read as it is, and says so once', async () => {
		await made('newer', { format: 2, bowls: 'soup' });

		const warned = spyOn(console, 'warn').mockImplementation(() => {});

		try {
			expect(await instances.read('newer')).toMatchObject({ format: 2, bowls: 'soup' });
			await instances.list();
			expect(warned.mock.calls.map(([line]) => line)).toEqual([
				'!! The instance newer is instance format 2, and this ender reads format 1: ender upgrade reads it as it was meant',
			]);
		} finally {
			warned.mockRestore();
		}
	});
});

describe('an instance as a page reads it', () => {
	test('says which optional entries are on, its resource and shader packs, and the pack it follows', async () => {
		const { info_ } = await import('../src/commands/instances');

		await instances.create('packed', {
			mods: [{ source: 'modrinth', id: 'zoomify', optional: true, description: 'Zoom with C' }],
			chosen: ['modrinth:zoomify'],
			resourcepacks: [{ source: 'modrinth', id: 'faithful-32x' }],
			pack: { source: 'gh:me/pack', mods: ['modrinth:zoomify'] },
		});

		const lines = [];
		const real = console.log;

		console.log = line => lines.push(line);

		try {
			await info_({ positionals: ['packed'], flags: { json: true } });
		} finally {
			console.log = real;
		}

		expect(JSON.parse(lines.join(''))).toMatchObject({
			name: 'packed',
			mods: [{ source: 'modrinth', id: 'zoomify', optional: true, description: 'Zoom with C' }],
			installed: [],
			chosen: ['modrinth:zoomify'],
			resourcepacks: [{ source: 'modrinth', id: 'faithful-32x' }],
			shaderpacks: [],
			pack: { source: 'gh:me/pack', mods: ['modrinth:zoomify'] },
		});
	});
});

describe('how an instance differs from the pack it follows', () => {
	const printed = async (run, args) => {
		const lines = [];
		const real = console.log;

		console.log = line => lines.push(line);

		try {
			await run(args);
		} finally {
			console.log = real;
		}

		return lines;
	};

	test("names what was dropped, pinned and added, and the jars ender did not lay down, apart from the pack's own", async () => {
		const { diff, info_ } = await import('../src/commands/instances');
		const manifest = await instances.create('drifted', {
			mods: [
				{ source: 'modrinth', id: 'sodium', version: '0.6.0' },
				{ source: 'modrinth', id: 'carried' },
				{ source: 'github', id: 'me/extra' },
			],
			pack: {
				source: 'gist:abc',
				mods: ['modrinth:sodium', 'modrinth:lithium'],
				own: {
					dropped: [{ source: 'modrinth', id: 'lithium' }],
					pinned: { 'modrinth:sodium': { version: '0.6.0', pack: '0.7.0' } },
				},
			},
		});
		const mods = instances.modsDir(manifest);

		await mkdir(join(mods, '..', 'mods-displaced'), { recursive: true });

		for (const file of ['sodium.jar', 'carried.jar', 'extra.jar', 'mine.jar', 'notes.txt'])
			await writeFile(join(mods, file), '');

		await writeFile(join(mods, '..', 'mods-displaced', 'sodium-copy.jar'), '');
		await instances.writeLock('drifted', {
			mods: [
				{ key: 'modrinth:sodium', filename: 'sodium.jar' },
				{ key: 'modrinth:carried', filename: 'carried.jar' },
				{ key: 'github:me/extra', filename: 'extra.jar' },
			],
			overrides: { 'mods/carried.jar': 'hash' },
		});

		const [json] = await printed(diff, { positionals: ['drifted'], flags: { json: true } });

		expect(JSON.parse(json)).toEqual({
			source: 'gist:abc',
			revision: null,
			dropped: ['modrinth:lithium'],
			pinned: [{ key: 'modrinth:sodium', version: '0.6.0', pack: '0.7.0' }],
			added: ['github:me/extra'],
			loose: ['mine.jar'],
			displaced: ['sodium-copy.jar'],
		});
		expect((await printed(diff, { positionals: ['drifted'], flags: {} })).slice(1, -1)).toEqual([
			'  dropped modrinth:lithium',
			'  pinned modrinth:sodium at 0.6.0, the pack has 0.7.0',
			'  added github:me/extra, which the pack does not have',
			'  mine.jar in mods/, put there by hand',
			'  1 jar sits in mods-displaced/, copies of mods the pack installs, which the game does not load',
		]);

		const [page] = await printed(info_, { positionals: ['drifted'], flags: { json: true } });

		expect(JSON.parse(page).differs.added).toEqual(['github:me/extra']);
	});

	test('says an instance plays its pack as the pack has it, and refuses one that follows none', async () => {
		const { diff } = await import('../src/commands/instances');

		await instances.create('faithful', {
			mods: [{ source: 'modrinth', id: 'sodium' }],
			pack: { source: 'gh:me/pack', mods: ['modrinth:sodium'] },
		});
		await instances.create('alone', {});
		await mkdir(join(instances.modsDir(await instances.read('faithful')), '..', 'mods-displaced'), { recursive: true });
		await writeFile(join(instances.modsDir(await instances.read('faithful')), '..', 'mods-displaced', 'old.jar'), '');

		expect((await printed(diff, { positionals: ['faithful'], flags: {} }))[0]).toContain(
			'faithful plays gh:me/pack as the pack has it',
		);
		await expect(diff({ positionals: ['alone'], flags: {} })).rejects.toThrow('alone follows no pack');
	});
});

/** A world's level.dat as the game writes one: gzipped NBT whose Data names the world and when it was played. */
const levelDat = (name, lastPlayed) =>
	Bun.gzipSync(
		writeNbt([
			[
				'Data',
				{
					type: TAG.compound,
					value: [
						['LevelName', { type: TAG.string, value: name }],
						['LastPlayed', { type: TAG.long, value: BigInt(lastPlayed) }],
					],
				},
			],
		]),
	);

describe('where an instance launches into', () => {
	const listed = async () => {
		const { ls } = await import('../src/commands/instances');
		const lines = [];
		const real = console.log;

		console.log = line => lines.push(line);

		try {
			await ls({ flags: { json: true } });
		} finally {
			console.log = real;
		}

		return JSON.parse(lines.join(''));
	};

	test("lists a client's worlds, the one played last first, and the servers its list shows, beside the one it joins unless told", async () => {
		const manifest = await instances.create('worldly', { type: 'client' });
		const saves = join(manifest.gameDir, 'saves');

		await Bun.write(join(saves, 'New World', 'level.dat'), levelDat('Our Farm', 1_000));
		await Bun.write(join(saves, 'New World (1)', 'level.dat'), levelDat('Skyblock', 2_000));
		await mkdir(join(saves, 'not a world'), { recursive: true });
		await Bun.write(
			join(manifest.gameDir, 'servers.dat'),
			writeNbt([
				[
					'servers',
					{
						type: TAG.list,
						value: {
							inner: TAG.compound,
							items: [
								[
									['name', { type: TAG.string, value: 'Family' }],
									['ip', { type: TAG.string, value: 'play.family.example' }],
								],
								[
									['hidden', { type: TAG.byte, value: 1 }],
									['ip', { type: TAG.string, value: 'localhost:25599' }],
									['name', { type: TAG.string, value: 'Minecraft Server' }],
								],
							],
						},
					},
				],
			]),
		);
		await instances.create('hosted', { type: 'server' });

		const [hosted, worldly] = (await listed()).toSorted((a, b) => a.name.localeCompare(b.name));

		expect(worldly).toMatchObject({
			worlds: [
				{ folder: 'New World (1)', name: 'Skyblock', lastPlayed: 2_000 },
				{ folder: 'New World', name: 'Our Farm', lastPlayed: 1_000 },
			],
			servers: [{ name: 'Family', address: 'play.family.example' }],
			joins: null,
		});
		expect(hosted).not.toHaveProperty('worlds');
	});

	test('finds a world by its folder, or by the name it shows when only one world has it, and names them when it cannot', () => {
		const worlds = [
			{ folder: 'New World', name: 'Skyblock' },
			{ folder: 'New World (1)', name: 'Skyblock' },
			{ folder: 'Farm', name: 'Our Farm' },
			{ folder: 'Our Farm', name: 'Old Farm' },
		];

		expect(worldNamed(worlds, 'New World (1)', 'family').folder).toBe('New World (1)');
		expect(worldNamed(worlds, 'Our Farm', 'family').folder).toBe('Our Farm');
		expect(worldNamed(worlds, 'Old Farm', 'family').folder).toBe('Our Farm');
		expect(() => worldNamed(worlds, 'Skyblock', 'family')).toThrow(
			'2 worlds are called "Skyblock"; name one by its folder: New World, New World (1)',
		);
		expect(() => worldNamed(worlds, 'Nether', 'family')).toThrow(
			'family has no world "Nether"; its worlds are New World, New World (1), Farm, Our Farm',
		);
		expect(() => worldNamed([], 'Nether', 'family')).toThrow('family has no world "Nether", nor any world yet');
	});
});

describe('settings', () => {
	test('a window size set on an instance is kept where the launch reads it, as numbers', async () => {
		const { set } = await import('../src/commands/instances');

		await instances.create('sized');
		await quietly(() => set({ positionals: ['window.width', '1280'], flags: { instance: 'sized' } }));
		await quietly(() => set({ positionals: ['window.height', '720'], flags: { instance: 'sized' } }));
		await quietly(() => set({ positionals: ['memory.max', '8192'], flags: { instance: 'sized' } }));

		const manifest = await instances.read('sized');

		expect(manifest.window).toEqual({ width: 1280, height: 720 });
		expect(manifest.memory).toEqual({ min: 512, max: 8192 });
		expect(manifest['window.width']).toBeUndefined();
		await expect(set({ positionals: ['window.width', 'wide'], flags: { instance: 'sized' } })).rejects.toThrow(
			'needs a number',
		);
	});

	test('a global switch is kept as a boolean, so "false" turns it off', async () => {
		const { config } = await import('../src/commands/settings');
		const { readConfig } = await import('../src/config');

		await quietly(() => config({ positionals: ['prerelease', 'true'] }));
		expect((await readConfig()).prerelease).toBe(true);
		await quietly(() => config({ positionals: ['prerelease', 'false'] }));
		expect((await readConfig()).prerelease).toBe(false);
		await quietly(() => config({ positionals: ['manageJava', 'false'] }));
		expect((await readConfig()).manageJava).toBe(false);
		await expect(config({ positionals: ['manageJava', 'off'] })).rejects.toThrow('true or false');
	});

	test('the sandbox is on, off or auto on an instance and in ender config, and turning it off says what mods reach', async () => {
		const { set } = await import('../src/commands/instances');
		const { config } = await import('../src/commands/settings');
		const { readConfig } = await import('../src/config');
		const said = [];
		const realWarn = console.warn;

		await instances.create('boxed');
		console.warn = line => said.push(line);

		try {
			await quietly(() => set({ positionals: ['sandbox', 'off'], flags: { instance: 'boxed' } }));
			await quietly(() => config({ positionals: ['sandbox', 'on'] }));
		} finally {
			console.warn = realWarn;
		}

		expect((await instances.read('boxed')).sandbox).toBe('off');
		expect((await readConfig()).sandbox).toBe('on');
		expect(said).toHaveLength(1);
		expect(said[0]).toContain('With no sandbox, any mod in boxed runs as you');

		await quietly(() => set({ positionals: ['sandbox', 'unset'], flags: { instance: 'boxed' } }));
		expect((await instances.read('boxed')).sandbox).toBeUndefined();
		await expect(set({ positionals: ['sandbox', 'maybe'], flags: { instance: 'boxed' } })).rejects.toThrow(
			'on, off or auto',
		);
		await expect(config({ positionals: ['sandbox', 'true'] })).rejects.toThrow('on, off or auto');
	});

	test('sleepAfter and wokenBy are for a server, and each takes only what it means', async () => {
		const { set } = await import('../src/commands/instances');
		const change = (instance, ...positionals) => quietly(() => set({ positionals, flags: { instance } }));

		await instances.create('house', { type: 'server' });
		await instances.create('mine');

		await change('house', 'sleepAfter', 'on');
		expect((await instances.read('house')).sleepAfter).toBe('2h');
		await change('house', 'sleepAfter', '45');
		expect((await instances.read('house')).sleepAfter).toBe('45m');
		await change('house', 'sleepAfter', 'off');
		expect((await instances.read('house')).sleepAfter).toBeUndefined();
		await expect(change('house', 'wokenBy', 'nobody')).rejects.toThrow('known or anyone');
		await expect(change('mine', 'sleepAfter', 'on')).rejects.toThrow('mine is a client instance');
	});

	test("a server's state is its doorman's word only while the doorman runs", async () => {
		const { status } = await import('../src/commands/serve');
		const { writeRecord } = await import('../src/doorman/record');
		const { processStart } = await import('../src/running');
		const printed = spyOn(console, 'log').mockImplementation(() => {});
		const state = async () => {
			printed.mockClear();
			await status({ positionals: ['house'], flags: { state: true } });

			return printed.mock.calls.flat();
		};

		try {
			await instances.create('house', { type: 'server' });
			expect(await state()).toEqual(['stopped']);

			const start = await processStart(process.pid);

			await writeRecord('house', { phase: 'asleep', pid: process.pid, start });
			expect(await state()).toEqual(['asleep']);

			const gone = Bun.spawn(['true']);

			await gone.exited;
			await writeRecord('house', { phase: 'asleep', pid: gone.pid, start });
			expect(await state()).toEqual(['stopped']);
		} finally {
			printed.mockRestore();
		}
	});

	test('--json lists every setting, unset as null; unset takes memory or the window away whole, and never what the instance is made of', async () => {
		const { set } = await import('../src/commands/instances');
		const printed = [];
		const real = console.log;

		await instances.create('tuned');
		await quietly(() => set({ positionals: ['memory.max', '8192'], flags: { instance: 'tuned' } }));
		await quietly(() => set({ positionals: ['server', 'play.example.com'], flags: { instance: 'tuned' } }));
		console.log = line => printed.push(line);

		try {
			await set({ positionals: [], flags: { instance: 'tuned', json: true } });
		} finally {
			console.log = real;
		}

		const shown = JSON.parse(printed.join(''));
		const manifestBefore = await instances.read('tuned');

		expect(shown['memory.max']).toBe(8192);
		expect(shown['memory.min']).toBe(512);
		expect(shown.server).toBe('play.example.com');
		expect(shown.javaPath).toBeNull();
		expect(shown.sandbox).toBeNull();
		expect(shown.loader).toBe(manifestBefore.loader?.type ?? null);
		expect(shown.loaderVersion).toBe(manifestBefore.loader?.version ?? null);

		await quietly(() => set({ positionals: ['memory.min', 'unset'], flags: { instance: 'tuned' } }));
		await quietly(() => set({ positionals: ['server', 'unset'], flags: { instance: 'tuned' } }));

		const manifest = await instances.read('tuned');

		expect(manifest.memory).toBeUndefined();
		expect(manifest.server).toBeUndefined();
		await expect(set({ positionals: ['minecraft', 'unset'], flags: { instance: 'tuned' } })).rejects.toThrow(
			'cannot be unset',
		);
	});

	test('ender config --json lists every setting, and of a key only whether it is set', async () => {
		const { config } = await import('../src/commands/settings');
		const printed = [];
		const real = console.log;

		await quietly(() => config({ positionals: ['curseforgeKey', 'secret-key'] }));
		await quietly(() => config({ positionals: ['upgradeOnLaunch', 'true'] }));
		console.log = line => printed.push(line);

		try {
			await config({ positionals: [], flags: { json: true } });
		} finally {
			console.log = real;
		}

		const shown = JSON.parse(printed.join(''));

		expect(printed.join('')).not.toContain('secret-key');
		expect(shown.curseforgeKey).toEqual({ set: true });
		expect(shown.githubToken).toEqual({ set: false });
		expect(shown.upgradeOnLaunch).toBe(true);
		expect(shown.javaPath).toBeNull();
		expect(shown.memory).toEqual({ min: 512, max: 4096 });
		expect(shown).not.toHaveProperty('format');
	});
});

describe('importing a pack', () => {
	const mrpack = () =>
		rawZip({
			'modrinth.index.json': JSON.stringify({
				name: 'Both Sides',
				dependencies: { minecraft: '26.3', 'fabric-loader': '0.19.5' },
				files: [
					{ path: 'mods/c.jar', downloads: ['https://e/c.jar'], env: { client: 'required', server: 'unsupported' } },
					{ path: 'mods/s.jar', downloads: ['https://e/s.jar'], env: { client: 'unsupported', server: 'required' } },
					{ path: 'mods/b.jar', downloads: ['https://e/b.jar'] },
				],
			}),
		});

	test('as a server takes the server side of it, and is a server instance; a client import takes the other', async () => {
		const { importAny } = await import('../src/commands/instances');
		const path = join(home, 'both.mrpack');

		await writeFile(path, mrpack());
		await quietly(() => importAny({ positionals: [path], flags: { server: true } }));

		const server = await instances.read('both-sides');

		expect(server.type).toBe('server');
		expect(server.mods.map(mod => mod.file).sort()).toEqual(['b.jar', 's.jar']);

		await quietly(() => importAny({ positionals: [path], flags: { name: 'client' } }));

		const client = await instances.read('client');

		expect(client.type).toBe('client');
		expect(client.mods.map(mod => mod.file).sort()).toEqual(['b.jar', 'c.jar']);
	});
});

test('export refuses a gist flag given without --gist, rather than ignoring it', async () => {
	const { exportPack } = await import('../src/commands/instances');

	await instances.create('shared');

	await expect(exportPack({ positionals: ['shared'], flags: { list: true } })).rejects.toThrow(
		'--list goes with --gist',
	);
	await expect(exportPack({ positionals: ['shared'], flags: { new: true } })).rejects.toThrow('--new goes with --gist');
});

test('export --gist prints the invite link beside the line that installs it, each a line of its own', async () => {
	const { exportPack } = await import('../src/commands/instances');
	const id = 'aa5e1f0c9b2d4e6f8a1b3c5d7e9f0a2b';
	const token = process.env.GITHUB_TOKEN;
	const fetched = spyOn(globalThis, 'fetch').mockImplementation(async () =>
		Response.json({ id, html_url: `https://gist.github.com/${id}` }, { status: 201 }),
	);
	const printed = [];
	const logged = spyOn(console, 'log').mockImplementation((...args) => printed.push(args.join(' ')));

	process.env.GITHUB_TOKEN = 'token';
	await instances.create('shared');

	try {
		await exportPack({ positionals: ['shared'], flags: { gist: true } });
	} finally {
		fetched.mockRestore();
		logged.mockRestore();
		if (token === undefined) delete process.env.GITHUB_TOKEN;
		else process.env.GITHUB_TOKEN = token;
	}

	const lines = printed.join('\n').split('\n');

	expect(lines).toContain(`  ender import gist:${id}   installs it anywhere`);
	expect(lines).toContain(
		`  https://fatlard1993.github.io/ender-index/join?pack=gist:${id}   invites someone new: what ender is, its download, and that line`,
	);
	expect(lines.findIndex(line => line.includes('/join?pack='))).toBe(
		lines.findIndex(line => line.includes('installs it anywhere')) + 1,
	);
});

test('deleting takes a name, and never the active instance for being in hand', async () => {
	const { remove } = await import('../src/commands/instances');
	const { updateConfig } = await import('../src/config');

	await instances.create('active');
	await updateConfig({ activeInstance: 'active' });

	await expect(remove({ positionals: [], flags: { yes: true } })).rejects.toThrow('ender delete <name>');
	expect(await instances.exists('active')).toBe(true);
	expect(await quietly(() => remove({ positionals: ['active'], flags: { yes: true } }))).toBe(0);
	expect(await instances.exists('active')).toBe(false);
});

describe('ender bump checking the mods first', () => {
	test('names each mod whose source has no build for the version, and asks no source for a jar on disk or a link', async () => {
		const { withoutBuildFor } = await import('../src/commands/mods');
		const asked = [];
		const resolve = async (entry, context) => {
			asked.push([entry.id, entry.version, context.minecraft]);

			if (entry.id === 'old/mod') throw new Error('no release fits fabric 26.4');

			return {};
		};
		const manifest = {
			name: 'survival',
			minecraft: '26.3',
			loader: { type: 'fabric' },
			mods: [
				{ source: 'github', id: 'old/mod' },
				{ source: 'modrinth', id: 'sodium', version: '0.6.0' },
				{ source: 'local', path: './x.jar' },
				{ source: 'url', url: 'https://example.com/y.jar' },
			],
		};

		expect(await withoutBuildFor(manifest, {}, '26.4', { resolve })).toEqual([
			{ key: 'github:old/mod', spec: 'gh:old/mod', reason: 'no release fits fabric 26.4' },
		]);
		expect(asked).toEqual([
			['old/mod', undefined, '26.4'],
			['sodium', undefined, '26.4'],
		]);
	});
});

describe('ender add on a mod an instance already has', () => {
	test('moves it to the version given, as ender crash suggests, rather than saying it is already declared', async () => {
		const { changeOver } = await import('../src/commands/mods');
		const manifest = { name: 'loose', mods: [{ source: 'modrinth', id: 'sodium', version: '0.6.1' }] };

		expect(changeOver(manifest, { source: 'modrinth', id: 'sodium', version: '0.6.0' })).toBe(
			'modrinth:sodium moved to 0.6.0, from 0.6.1',
		);
		expect(manifest.mods[0].version).toBe('0.6.0');
		expect(manifest.pack).toBeUndefined();
		expect(changeOver(manifest, { source: 'modrinth', id: 'sodium' })).toBeUndefined();
	});
});
