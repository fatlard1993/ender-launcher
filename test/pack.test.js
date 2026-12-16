import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test';

import { listEntries, readEntryJson } from '../src/archive';
import { packFrom, parseEnderPack } from '../src/instance/enderPack';
import {
	detectPack,
	layReadme,
	leftOutLine,
	readPack,
	readmeBeside,
	recordOverrides,
	unpackInto,
	updateOverrides,
} from '../src/instance/pack';
import { writeZip } from '../src/zipWriter';
import { zipped } from './jars';

let directory;

const zip = async (name, build) => {
	const staging = join(directory, name);

	await mkdir(staging, { recursive: true });
	await build(staging);

	const archive = join(directory, `${name}.zip`);

	await zipped(staging, archive);

	return archive;
};

beforeAll(async () => {
	directory = await mkdtemp(join(tmpdir(), 'ender-pack-'));
});

afterAll(async () => {
	await rm(directory, { recursive: true, force: true });
});

describe('pack detection reads the contents, not the extension', () => {
	test('a modrinth index makes it an mrpack', async () => {
		const path = await zip('mr', async staging => {
			await writeFile(join(staging, 'modrinth.index.json'), '{"dependencies":{"minecraft":"1.0"}}');
		});

		expect(await detectPack(path)).toBe('mrpack');
	});

	test('a curseforge manifest makes it a curseforge pack', async () => {
		const path = await zip('cf', async staging => {
			await writeFile(join(staging, 'manifest.json'), '{"minecraft":{"version":"1.0"}}');
		});

		expect(await detectPack(path)).toBe('curseforge');
	});

	test('bare jars make it a mods archive', async () => {
		const path = await zip('bare', async staging => {
			await writeFile(join(staging, 'a.jar'), 'x');
		});

		expect(await detectPack(path)).toBe('mods');
	});

	test('an archive with neither is refused', async () => {
		const path = await zip('nothing', async staging => {
			await writeFile(join(staging, 'readme.txt'), 'x');
		});

		await expect(detectPack(path)).rejects.toThrow('Not a modpack');
	});
});

describe('modrinth packs', () => {
	test('game version, loader and referenced files all come across', async () => {
		const path = await zip('full-mr', async staging => {
			await writeFile(
				join(staging, 'modrinth.index.json'),
				JSON.stringify({
					name: 'demo',
					dependencies: { minecraft: '26.3', 'fabric-loader': '0.19.5' },
					files: [
						{
							path: 'mods/thing.jar',
							hashes: { sha1: 'abc123' },
							downloads: ['https://example.com/thing.jar'],
						},
					],
				}),
			);
		});

		const pack = await readPack(path, {});

		expect(pack.manifest.minecraft).toBe('26.3');
		expect(pack.manifest.loader).toEqual({ type: 'fabric', version: '0.19.5' });
		expect(pack.manifest.mods).toEqual([
			{ source: 'url', url: 'https://example.com/thing.jar', file: 'thing.jar', checksum: 'sha1:abc123' },
		]);
	});

	test('a file unsupported on this side is left out', async () => {
		const path = await zip('env-mr', async staging => {
			await writeFile(
				join(staging, 'modrinth.index.json'),
				JSON.stringify({
					dependencies: { minecraft: '26.3' },
					files: [
						{ path: 'mods/c.jar', downloads: ['https://e/c.jar'], env: { client: 'required', server: 'unsupported' } },
						{ path: 'mods/s.jar', downloads: ['https://e/s.jar'], env: { client: 'unsupported', server: 'required' } },
					],
				}),
			);
		});

		expect((await readPack(path, { side: 'client' })).manifest.mods).toHaveLength(1);
		expect((await readPack(path, { side: 'server' })).manifest.mods[0].file).toBe('s.jar');
	});
});

describe('curseforge packs', () => {
	// CurseForge writes `<loader>-<version>`; Modrinth writes `fabric-loader`. Two key spaces.
	test('the loader id splits at the first dash, and the version may contain more', async () => {
		const path = await zip('cf-loader', async staging => {
			await writeFile(
				join(staging, 'manifest.json'),
				JSON.stringify({
					minecraft: { version: '1.21.1', modLoaders: [{ id: 'neoforge-21.1.5-beta', primary: true }] },
					files: [{ projectID: 238222, fileID: 555, required: true }],
				}),
			);
		});

		const pack = await readPack(path, {});

		expect(pack.manifest.loader).toEqual({ type: 'neoforge', version: '21.1.5-beta' });
		expect(pack.manifest.mods).toEqual([{ source: 'curseforge', id: '238222', version: '555' }]);
	});

	test('a file marked required: false is offered as optional, off until a player turns it on', async () => {
		const path = await zip('cf-optional', async staging => {
			await writeFile(
				join(staging, 'manifest.json'),
				JSON.stringify({
					minecraft: { version: '1.21.1', modLoaders: [{ id: 'fabric-0.16.9', primary: true }] },
					files: [
						{ projectID: 238222, fileID: 555, required: true },
						{ projectID: 306612, fileID: 777, required: false },
						{ projectID: 419699, fileID: 888 },
					],
				}),
			);
		});

		const { mods } = (await readPack(path, {})).manifest;

		expect(mods.map(mod => [mod.id, mod.optional ?? false])).toEqual([
			['238222', false],
			['306612', true],
			['419699', false],
		]);
	});

	test('kept in a repository, is read from the folder its zip unpacks to, with the overrides beside it', async () => {
		const path = await zip('cf-repository', async staging => {
			const root = join(staging, 'Some-Pack-main');

			await mkdir(join(root, 'overrides', 'config'), { recursive: true });
			await writeFile(
				join(root, 'manifest.json'),
				JSON.stringify({
					manifestType: 'minecraftModpack',
					name: 'Some Pack',
					version: '2.0',
					minecraft: { version: '1.20.1', modLoaders: [{ id: 'forge-47.2.0', primary: true }] },
					files: [{ projectID: 238222, fileID: 555, required: true }],
				}),
			);
			await writeFile(join(root, 'overrides', 'config', 'jei.toml'), 'x = 1');
			await writeFile(join(root, 'README.md'), '# Some Pack');
		});

		expect(await detectPack(path)).toBe('curseforge');

		const read = await readPack(path, {});

		expect(read.manifest).toEqual({
			name: 'Some Pack',
			minecraft: '1.20.1',
			loader: { type: 'forge', version: '47.2.0' },
			mods: [{ source: 'curseforge', id: '238222', version: '555' }],
		});
		expect(read.overridePrefixes).toEqual(['Some-Pack-main/overrides/']);
		expect(await unpackInto(path, read, join(directory, 'cf-repository-game'))).toEqual(['config/jei.toml']);
	});

	test("a web app's manifest.json is not a CurseForge pack", async () => {
		const path = await zip('web-manifest', async staging => {
			const root = join(staging, 'site-main');

			await mkdir(root, { recursive: true });
			await writeFile(join(root, 'manifest.json'), JSON.stringify({ name: 'Site', start_url: '/', icons: [] }));
		});

		await expect(detectPack(path)).rejects.toThrow('Not a modpack');
	});
});

describe('a bare mods archive cannot invent a version', () => {
	test('it says so rather than guessing', async () => {
		const path = await zip('bare2', async staging => {
			await writeFile(join(staging, 'a.jar'), 'x');
		});

		await expect(readPack(path, {})).rejects.toThrow('names no version');
	});

	test('and is happy once told', async () => {
		const path = await zip('bare3', async staging => {
			await writeFile(join(staging, 'a.jar'), 'x');
		});

		expect((await readPack(path, { minecraft: '26.3' })).manifest.minecraft).toBe('26.3');
	});
});

describe('archive reading', () => {
	test('lists entries and reads one back as json', async () => {
		const path = await zip('read', async staging => {
			await mkdir(join(staging, 'nested'), { recursive: true });
			await writeFile(join(staging, 'nested', 'data.json'), '{"ok":true}');
		});

		expect(await listEntries(path)).toContain('nested/data.json');
		expect(await readEntryJson(path, 'nested/data.json')).toEqual({ ok: true });
		expect(await readEntryJson(path, 'missing.json')).toBeUndefined();
	});
});

describe('an ender pack', () => {
	const pack = {
		name: 'Ship Life',
		minecraft: '26.3',
		loader: 'fabric',
		mods: ['gh:fatlard1993/big-boats', { spec: 'gh:fatlard1993/fence-posts', version: '3.0.1' }],
	};

	test('lists the mods it chose by spec, a version only where one is pinned, and says all that is wrong with it', () => {
		expect(parseEnderPack(JSON.stringify(pack)).mods).toEqual([
			{ spec: 'gh:fatlard1993/big-boats' },
			{ spec: 'gh:fatlard1993/fence-posts', version: '3.0.1' },
		]);
		expect(() => parseEnderPack({ loader: 'bukkit', mods: [{}] }, { file: 'x.json' })).toThrow(
			'x.json names no "minecraft" version; names no "loader" of fabric, quilt, forge, neoforge, vanilla; mods[0] is neither a spec nor { "spec": ... }',
		);
	});

	test("is an instance's chosen mods, and leaves out what only this machine can reach", () => {
		const { pack: written, left } = packFrom({
			name: 'Ship Life',
			minecraft: '26.3',
			loader: { type: 'fabric', version: '0.19.5' },
			mods: [
				{ source: 'github', id: 'fatlard1993/big-boats' },
				{ source: 'github', id: 'fatlard1993/fence-posts', version: '3.0.1' },
				{ source: 'modrinth', id: 'sodium' },
				{ source: 'local', path: '/home/me/mine.jar' },
			],
		});

		expect(written).toEqual({
			format: 1,
			name: 'Ship Life',
			minecraft: '26.3',
			loader: 'fabric',
			mods: ['gh:fatlard1993/big-boats', { spec: 'gh:fatlard1993/fence-posts', version: '3.0.1' }, 'mr:sodium'],
		});
		expect(left).toEqual([{ source: 'local', path: '/home/me/mine.jar' }]);
	});

	test('is read from its file alone, its mods left as specs for the index to place', async () => {
		const path = join(directory, 'ender.pack.json');

		await writeFile(path, JSON.stringify(pack));

		expect(await detectPack(path)).toBe('ender');

		const read = await readPack(path, {});

		expect(read.manifest).toEqual({ name: 'Ship Life', minecraft: '26.3', loader: { type: 'fabric' }, mods: [] });
		expect(read.specs).toHaveLength(2);
	});

	test("in a repository's zip, carries the game's own files beside it, and not the repository's", async () => {
		const path = await zip('repo', async staging => {
			await mkdir(join(staging, 'ship-life-HEAD', 'config'), { recursive: true });
			await writeFile(join(staging, 'ship-life-HEAD', 'ender.pack.json'), JSON.stringify(pack));
			await writeFile(join(staging, 'ship-life-HEAD', 'config', 'boats.json'), '{}');
			await writeFile(join(staging, 'ship-life-HEAD', 'options.txt'), 'fov:0.5');
			await writeFile(join(staging, 'ship-life-HEAD', 'README.md'), '# Ship Life');
		});

		expect(await detectPack(path)).toBe('ender');

		const read = await readPack(path, {});
		const gameDir = join(directory, 'ship-life-game');

		expect((await unpackInto(path, read, gameDir)).sort()).toEqual(['config/boats.json', 'options.txt']);
	});
});

describe('a packwiz pack', () => {
	const toml = lines => lines.join('\n');

	test('becomes its mods, Modrinth and CurseForge ones kept updatable, and the game files beside it', async () => {
		const path = await zip('packwiz', async staging => {
			const root = join(staging, 'my-pack-HEAD');

			await mkdir(join(root, 'mods'), { recursive: true });
			await mkdir(join(root, 'config'), { recursive: true });
			await writeFile(
				join(root, 'pack.toml'),
				toml([
					'name = "My Pack"',
					'pack-format = "packwiz:1.1.0"',
					'[index]',
					'file = "index.toml"',
					'[versions]',
					'minecraft = "1.21.1"',
					'fabric = "0.16.5"',
				]),
			);
			await writeFile(
				join(root, 'index.toml'),
				toml([
					'hash-format = "sha256"',
					...['sodium', 'jei', 'lonely', 'server-only'].flatMap(mod => [
						'[[files]]',
						`file = "mods/${mod}.pw.toml"`,
						'metafile = true',
					]),
					'[[files]]',
					'file = "config/sodium.json"',
				]),
			);
			await writeFile(
				join(root, 'mods', 'sodium.pw.toml'),
				toml(['name = "Sodium"', 'side = "client"', '[update.modrinth]', 'mod-id = "AANobbMI"', 'version = "abc123"']),
			);
			await writeFile(
				join(root, 'mods', 'jei.pw.toml'),
				toml([
					'name = "JEI"',
					'[download]',
					'mode = "metadata:curseforge"',
					'[update.curseforge]',
					'project-id = 238222',
					'file-id = 5101365',
				]),
			);
			await writeFile(
				join(root, 'mods', 'lonely.pw.toml'),
				toml([
					'name = "Lonely"',
					'filename = "lonely-1.0.jar"',
					'[download]',
					'url = "https://example.invalid/lonely-1.0.jar"',
					'hash-format = "sha1"',
					'hash = "ABC"',
				]),
			);
			await writeFile(
				join(root, 'mods', 'server-only.pw.toml'),
				toml(['name = "Server"', 'side = "server"', '[update.modrinth]', 'mod-id = "srv"', 'version = "1"']),
			);
			await writeFile(join(root, 'config', 'sodium.json'), '{}');
			await writeFile(join(root, 'README.md'), '# My Pack');
		});

		expect(await detectPack(path)).toBe('packwiz');

		const read = await readPack(path, {});

		expect(read.manifest).toEqual({
			name: 'My Pack',
			minecraft: '1.21.1',
			loader: { type: 'fabric', version: '0.16.5' },
			mods: [
				{ source: 'modrinth', id: 'AANobbMI', version: 'abc123' },
				{ source: 'curseforge', id: '238222', version: '5101365' },
				{ source: 'url', url: 'https://example.invalid/lonely-1.0.jar', file: 'lonely-1.0.jar', checksum: 'sha1:ABC' },
			],
		});
		expect(await unpackInto(path, read, join(directory, 'packwiz-game'))).toEqual(['config/sodium.json']);
	});

	test('offers a mod its [option] makes optional, with its description, on at the start only when its default is', async () => {
		const path = await zip('packwiz-optional', async staging => {
			const root = join(staging, 'opt-pack');

			await mkdir(join(root, 'mods'), { recursive: true });
			await writeFile(
				join(root, 'pack.toml'),
				toml([
					'name = "Opt"',
					'[index]',
					'file = "index.toml"',
					'[versions]',
					'minecraft = "1.21.1"',
					'fabric = "0.16.5"',
				]),
			);
			await writeFile(
				join(root, 'index.toml'),
				toml(
					['shaders', 'minimap', 'sodium'].flatMap(mod => [
						'[[files]]',
						`file = "mods/${mod}.pw.toml"`,
						'metafile = true',
					]),
				),
			);
			await writeFile(
				join(root, 'mods', 'shaders.pw.toml'),
				toml([
					'name = "Shaders"',
					'[option]',
					'optional = true',
					'default = false',
					'description = "Pretty, if your card can"',
					'[update.modrinth]',
					'mod-id = "shd"',
					'version = "1"',
				]),
			);
			await writeFile(
				join(root, 'mods', 'minimap.pw.toml'),
				toml([
					'name = "Minimap"',
					'[option]',
					'optional = true',
					'default = true',
					'[update.modrinth]',
					'mod-id = "map"',
					'version = "1"',
				]),
			);
			await writeFile(
				join(root, 'mods', 'sodium.pw.toml'),
				toml([
					'name = "Sodium"',
					'[option]',
					'optional = false',
					'[update.modrinth]',
					'mod-id = "AANobbMI"',
					'version = "2"',
				]),
			);
		});

		expect((await readPack(path, {})).manifest.mods).toEqual([
			{ source: 'modrinth', id: 'shd', version: '1', optional: true, description: 'Pretty, if your card can' },
			{ source: 'modrinth', id: 'map', version: '1', optional: true, chosen: true },
			{ source: 'modrinth', id: 'AANobbMI', version: '2' },
		]);
	});

	test('takes a CurseForge mod from Modrinth where Modrinth has the very same file, and says how many', async () => {
		const { preferModrinth } = await import('../src/instance/pack');
		const mods = [
			{ source: 'curseforge', id: '238222', version: '5101365', checksum: 'sha1:aaa' },
			{ source: 'curseforge', id: '1', version: '2', checksum: 'sha1:bbb' },
			{ source: 'curseforge', id: '3', version: '4' },
			{ source: 'modrinth', id: 'AANobbMI', version: 'abc123' },
		];
		const asked = [];
		const moved = await preferModrinth(mods, {
			byHash: async hashes => {
				asked.push(...hashes);

				return new Map([['aaa', { project: 'u6dRKJwZ', version: 'v1' }]]);
			},
		});

		expect(asked).toEqual(['aaa', 'bbb']);
		expect(moved).toBe(1);
		expect(mods.map(mod => `${mod.source}:${mod.id}`)).toEqual([
			'modrinth:u6dRKJwZ',
			'curseforge:1',
			'curseforge:3',
			'modrinth:AANobbMI',
		]);
		expect(
			await preferModrinth(mods, {
				byHash: async () => {
					throw new Error('offline');
				},
			}),
		).toBe(0);
	});

	test('whose index lists no mods, as packwiz leaves it until refreshed, has the mod files beside it read', async () => {
		const path = await zip('packwiz-stale', async staging => {
			await mkdir(join(staging, 'mods'), { recursive: true });
			await writeFile(
				join(staging, 'pack.toml'),
				toml(['name = "Stale"', '[versions]', 'minecraft = "1.18.2"', 'fabric = "0.18.4"']),
			);
			await writeFile(join(staging, 'index.toml'), 'hash-format = "sha256"\n');
			await writeFile(
				join(staging, 'mods', 'create.pw.toml'),
				toml(['name = "Create"', '[update.curseforge]', 'project-id = 328085', 'file-id = 1']),
			);
		});

		expect((await readPack(path, {})).manifest.mods).toEqual([{ source: 'curseforge', id: '328085', version: '1' }]);
	});
});

describe('a CurseForge instance kept as a pack', () => {
	const addon = (addonID, categoryClassID, fileID, sha1, fileNameOnDisk = `${addonID}.jar`) => ({
		addonID,
		name: `Project ${addonID}`,
		categoryClassID,
		fileNameOnDisk,
		installedFile: {
			id: fileID,
			projectId: addonID,
			hashes: [
				{ type: 1, value: sha1 },
				{ type: 2, value: 'md5-is-not-read' },
			],
		},
	});
	const instance = (fields = {}) =>
		JSON.stringify({
			name: 'All of Fabric 7 (Dev)',
			gameVersion: '1.20.1',
			baseModLoader: { type: 4, forgeVersion: '0.16.0', name: 'fabric-0.16.0-1.20.1' },
			installedAddons: [
				addon(790626, 6, 5676012, 'CD9D43AC'),
				addon(238222, 6, 4712866, 'aaa'),
				addon(331936, 6, 5000000, 'bbb', 'zoomify.jar.disabled'),
				addon(457570, 12, 5100000, 'ccc', 'faithful.zip'),
				addon(511102, 6552, 5200000, 'ddd', 'complementary.zip'),
				addon(999999, 17, 5300000, 'eee', 'a-world.zip'),
			],
			...fields,
		});
	const byHash = async hashes =>
		new Map(hashes.filter(hash => hash === 'aaa').map(hash => [hash, { project: 'u6dRKJwZ', version: 'v1' }]));

	test('becomes its mods, resource and shader packs by CurseForge project and file, Modrinth where it has the same file, and the game files beside it', async () => {
		const path = await zip('curseforge-instance', async staging => {
			const root = join(staging, 'All-of-Fabric-7-main');

			await mkdir(join(root, 'config'), { recursive: true });
			await writeFile(join(root, 'minecraftinstance.json'), instance());
			await writeFile(join(root, 'config', 'sodium.json'), '{}');
			await writeFile(join(root, 'README.md'), '# All of Fabric 7');
			await writeFile(join(root, 'InstanceSync.jar'), 'not a mod');
		});

		expect(await detectPack(path)).toBe('curseforge-instance');

		const read = await readPack(path, { byHash });

		expect(read.manifest).toEqual({
			name: 'All of Fabric 7 (Dev)',
			minecraft: '1.20.1',
			loader: { type: 'fabric', version: '0.16.0' },
			mods: [
				{ source: 'curseforge', id: '790626', version: '5676012', checksum: 'sha1:cd9d43ac' },
				{ source: 'modrinth', id: 'u6dRKJwZ', version: 'v1' },
				{ source: 'curseforge', id: '331936', version: '5000000', checksum: 'sha1:bbb', optional: true },
			],
			resourcepacks: [{ source: 'curseforge', id: '457570', version: '5100000', checksum: 'sha1:ccc' }],
			shaderpacks: [{ source: 'curseforge', id: '511102', version: '5200000', checksum: 'sha1:ddd' }],
		});
		expect(read.summary).toBe('1 CurseForge file comes from Modrinth instead, the same file by its checksum');
		expect(await unpackInto(path, read, join(directory, 'curseforge-instance-game'))).toEqual(['config/sodium.json']);
		expect(read.leftOut.toSorted()).toEqual(['InstanceSync.jar', 'README.md']);
	});

	test('is read from its file alone, with nothing beside it to lay down', async () => {
		const path = join(directory, 'alone', 'minecraftinstance.json');

		await mkdir(join(directory, 'alone'), { recursive: true });
		await writeFile(path, instance());

		expect(await detectPack(path)).toBe('curseforge-instance');

		const read = await readPack(path, { byHash });

		expect(read.manifest.mods).toHaveLength(3);
		expect(read.overridePrefixes).toEqual([]);
	});

	test("names its loader by CurseForge's number for it, and is vanilla with none", async () => {
		const loaderOf = async (baseModLoader, name) => {
			const path = join(directory, name, 'minecraftinstance.json');

			await mkdir(join(directory, name), { recursive: true });
			await writeFile(path, instance({ baseModLoader }));

			return (await readPack(path, { byHash })).manifest.loader;
		};

		expect(await loaderOf({ type: 1, forgeVersion: '47.2.0' }, 'forge')).toEqual({ type: 'forge', version: '47.2.0' });
		expect(await loaderOf({ type: 5, forgeVersion: '0.26.0' }, 'quilt')).toEqual({ type: 'quilt', version: '0.26.0' });
		expect(await loaderOf({ type: 6, forgeVersion: '21.1.77' }, 'neoforge')).toEqual({
			type: 'neoforge',
			version: '21.1.77',
		});
		expect(await loaderOf(undefined, 'vanilla')).toEqual({ type: 'vanilla' });
	});

	test('is refused when it names no game version', async () => {
		const path = join(directory, 'versionless', 'minecraftinstance.json');

		await mkdir(join(directory, 'versionless'), { recursive: true });
		await writeFile(path, instance({ gameVersion: undefined }));

		await expect(readPack(path, { byHash })).rejects.toThrow('minecraftinstance.json names no gameVersion');
	});
});

describe('a bare mods archive', () => {
	test('lays only its jars into mods/, wherever they sat, and nothing beside them', async () => {
		const path = await zip('jars-only', async staging => {
			await mkdir(join(staging, 'extra', 'deeper'), { recursive: true });
			await writeFile(join(staging, 'a.jar'), 'a');
			await writeFile(join(staging, 'readme.txt'), 'read me');
			await writeFile(join(staging, 'extra', 'b.jar'), 'b');
			await writeFile(join(staging, 'extra', 'notes.md'), 'notes');
			await writeFile(join(staging, 'extra', 'deeper', 'c.jar'), 'c');
		});
		const pack = await readPack(path, { minecraft: '26.3' });
		const gameDir = join(directory, 'jars-only-game');

		expect((await unpackInto(path, pack, gameDir)).sort()).toEqual(['a.jar', 'b.jar', 'c.jar']);
		expect((await readdir(join(gameDir, 'mods'))).sort()).toEqual(['a.jar', 'b.jar', 'c.jar']);
		expect(await readdir(gameDir)).toEqual(['mods']);
	});
});

test('a modrinth pack that gives a file no download is refused by that file, not by a link that is not one', async () => {
	const path = await zip('no-download', async staging => {
		await writeFile(
			join(staging, 'modrinth.index.json'),
			JSON.stringify({ dependencies: { minecraft: '26.3' }, files: [{ path: 'mods/x.jar', downloads: [] }] }),
		);
	});

	await expect(readPack(path, {})).rejects.toThrow('gives no download for mods/x.jar');
});

describe('what a pack carries beside its mods', () => {
	test("an mrpack's resource and shader packs go to their own folders, and its optional files are offered", async () => {
		const file = (path, env) => ({
			path,
			downloads: [`https://cdn.modrinth.com/${path}`],
			hashes: { sha1: 'a'.repeat(40) },
			...(env ? { env } : {}),
		});
		const path = await zip('mr-kinds', async staging => {
			await writeFile(
				join(staging, 'modrinth.index.json'),
				JSON.stringify({
					name: 'Kinds',
					dependencies: { minecraft: '26.3', 'fabric-loader': '0.20.1' },
					files: [
						file('mods/sodium.jar'),
						file('mods/zoom.jar', { client: 'optional', server: 'unsupported' }),
						file('resourcepacks/Faithful.zip'),
						file('shaderpacks/Complementary.zip'),
						file('config/stray.json'),
					],
				}),
			);
		});
		const { manifest } = await readPack(path, {});

		expect(manifest.mods.map(mod => [mod.file, mod.optional ?? false])).toEqual([
			['sodium.jar', false],
			['zoom.jar', true],
		]);
		expect(manifest.resourcepacks.map(entry => entry.file)).toEqual(['Faithful.zip']);
		expect(manifest.shaderpacks.map(entry => entry.file)).toEqual(['Complementary.zip']);
	});

	test('an ender pack names resource and shader packs, optional entries, and writes them back as it read them', () => {
		const pack = parseEnderPack(
			JSON.stringify({
				name: 'House',
				minecraft: '26.3',
				loader: 'fabric',
				mods: ['gh:a/b', { spec: 'mr:zoomify', optional: true, description: 'Zoom with C', default: true }],
				resourcepacks: ['mr:faithful-32x', { spec: 'https://example.com/r.zip', optional: true }],
				shaderpacks: [{ spec: 'mr:complementary-reimagined', version: 'r5.9' }],
			}),
		);

		expect(pack.mods[1]).toEqual({ spec: 'mr:zoomify', optional: true, description: 'Zoom with C', chosen: true });
		expect(pack.resourcepacks).toEqual([
			{ source: 'modrinth', id: 'faithful-32x' },
			{ source: 'url', url: 'https://example.com/r.zip', optional: true },
		]);
		expect(pack.shaderpacks).toEqual([{ source: 'modrinth', id: 'complementary-reimagined', version: 'r5.9' }]);

		const { pack: written } = packFrom({
			name: 'House',
			minecraft: '26.3',
			loader: { type: 'fabric' },
			mods: [
				{ source: 'github', id: 'a/b' },
				{ source: 'modrinth', id: 'zoomify', optional: true, description: 'Zoom with C' },
			],
			resourcepacks: pack.resourcepacks,
			shaderpacks: pack.shaderpacks,
			chosen: ['modrinth:zoomify'],
		});

		expect(written.mods).toEqual([
			'gh:a/b',
			{ spec: 'mr:zoomify', optional: true, description: 'Zoom with C', default: true },
		]);
		expect(written.resourcepacks).toEqual(['mr:faithful-32x', { spec: 'https://example.com/r.zip', optional: true }]);
		expect(written.shaderpacks).toEqual([{ spec: 'mr:complementary-reimagined', version: 'r5.9' }]);
	});

	test("an ender pack's resource and shader packs are only Modrinth, CurseForge or links", () => {
		const pack = list => JSON.stringify({ minecraft: '26.3', loader: 'fabric', mods: [], resourcepacks: list });

		for (const bad of [['gh:a/b'], ['./pack.zip'], ['mr:..'], 'mr:x']) {
			expect(() => parseEnderPack(pack(bad))).toThrow('resourcepacks');
		}
	});
});

describe("a pack's pins and its byline", () => {
	const pack = extra => JSON.stringify({ name: 'P', minecraft: '26.3', loader: 'fabric', mods: [], ...extra });

	test('pins a loader version, names its version and author, and asks for memory in megabytes', () => {
		expect(parseEnderPack(pack({ loaderVersion: '0.20.1', version: '3', author: 'Ada', memory: 6144 }))).toMatchObject({
			loaderVersion: '0.20.1',
			version: '3',
			author: 'Ada',
			memory: 6144,
		});

		for (const [extra, said] of [
			[{ loaderVersion: 7 }, 'loaderVersion'],
			[{ loader: 'vanilla', loaderVersion: '1' }, 'no loader'],
			[{ memory: '6G' }, 'memory'],
			[{ memory: 100 }, 'memory'],
		]) {
			expect(() => parseEnderPack(pack(extra))).toThrow(said);
		}
	});

	test('names its format, 1 when it names none, and reads a newer one, saying this ender may misread it', async () => {
		expect(parseEnderPack(pack()).format).toBe(1);
		expect(parseEnderPack(pack({ format: 2 })).format).toBe(2);

		for (const format of [0, '1', 1.5]) expect(() => parseEnderPack(pack({ format }))).toThrow('"format"');

		const path = join(directory, 'newer.ender.pack.json');
		await writeFile(path, pack({ format: 2 }));
		const warned = spyOn(console, 'warn').mockImplementation(() => {});

		try {
			expect((await readPack(path)).manifest.minecraft).toBe('26.3');
			expect(warned.mock.calls.map(([line]) => line)).toContain(
				'!! newer.ender.pack.json is pack format 2, and this ender reads format 1: ender upgrade reads it as it was meant',
			);
		} finally {
			warned.mockRestore();
		}
	});

	test('writes the loader version only when asked to pin it, and the memory an instance asks for', () => {
		const manifest = {
			name: 'P',
			minecraft: '26.3',
			loader: { type: 'fabric', version: '0.20.1' },
			memory: { min: 512, max: 6144 },
			mods: [],
			pack: { version: '2', author: 'Ada' },
		};

		expect(packFrom(manifest).pack).toEqual({
			format: 1,
			name: 'P',
			version: '2',
			author: 'Ada',
			minecraft: '26.3',
			loader: 'fabric',
			memory: 6144,
			mods: [],
		});
		expect(packFrom(manifest, { pinLoader: true, version: '3' }).pack).toMatchObject({
			version: '3',
			loaderVersion: '0.20.1',
		});
	});
});

describe("a pack's files on update", () => {
	const packZip = async (name, files) =>
		zip(name, async staging => {
			await writeFile(
				join(staging, 'ender.pack.json'),
				JSON.stringify({ minecraft: '26.3', loader: 'fabric', mods: [] }),
			);

			for (const [path, text] of Object.entries(files)) {
				await mkdir(join(staging, path, '..'), { recursive: true });
				await writeFile(join(staging, path), text);
			}
		});

	test("rewrites what the pack changed while the player's copy is the pack's, and keeps what the player edited or removed", async () => {
		const gameDir = join(directory, 'overrides-game');
		const first = await packZip('overrides-1', {
			'config/a.json': 'a1',
			'config/b.json': 'b1',
			'config/c.json': 'c1',
			'options.txt': 'o1',
		});
		const pack1 = await readPack(first, {});
		const written = await unpackInto(first, pack1, gameDir);
		const recorded = await recordOverrides(gameDir, written);

		await writeFile(join(gameDir, 'config', 'b.json'), 'b-mine');
		await rm(join(gameDir, 'config', 'c.json'));
		await mkdir(join(gameDir, 'config'), { recursive: true });
		await writeFile(join(gameDir, 'config', 'theirs.json'), 'theirs-before');

		const second = await packZip('overrides-2', {
			'config/a.json': 'a2',
			'config/b.json': 'b2',
			'config/c.json': 'c2',
			'config/new.json': 'n1',
			'config/theirs.json': 'pack-version',
			'options.txt': 'o1',
		});
		const update = await updateOverrides(second, await readPack(second, {}), gameDir, recorded);
		const read = path => Bun.file(join(gameDir, path)).text();

		expect(update.written.toSorted()).toEqual(['config/a.json', 'config/new.json']);
		expect(update.kept.toSorted()).toEqual(['config/b.json', 'config/c.json', 'config/theirs.json']);
		expect(await read('config/a.json')).toBe('a2');
		expect(await read('config/b.json')).toBe('b-mine');
		expect(await Bun.file(join(gameDir, 'config', 'c.json')).exists()).toBe(false);
		expect(await read('config/theirs.json')).toBe('theirs-before');
		expect(Object.keys(update.record).toSorted()).toEqual([
			'config/a.json',
			'config/b.json',
			'config/c.json',
			'config/new.json',
			'options.txt',
		]);

		// The next update holds the player to what they have now, which is still theirs
		const third = await updateOverrides(second, await readPack(second, {}), gameDir, update.record);

		expect(third.written).toEqual([]);
	});
});

describe('a pack that names paths outside where they belong', () => {
	const hostile = async (name, entries) => {
		const path = join(directory, `${name}.zip`);

		await Bun.write(
			path,
			writeZip(
				Object.entries(entries).map(([entry, text]) => ({ name: entry, bytes: new TextEncoder().encode(text) })),
			),
		);

		return path;
	};

	test('is refused when its loose files would climb out of the game directory, on import and on update', async () => {
		const gameDir = join(directory, 'hostile-game');
		const path = await hostile('hostile-overrides', {
			'modrinth.index.json': JSON.stringify({ dependencies: { minecraft: '26.3' }, files: [] }),
			'overrides/../../escaped.txt': 'out',
		});
		const pack = await readPack(path, {});

		await expect(unpackInto(path, pack, gameDir)).rejects.toThrow('escapes');
		await expect(updateOverrides(path, pack, gameDir, {})).rejects.toThrow('escapes');
		expect(await Bun.file(join(directory, 'escaped.txt')).exists()).toBe(false);
	});

	test('has each listed file land in its own folder by its name alone, whatever path the pack gives', async () => {
		const file = path => ({ path, downloads: [`https://cdn.modrinth.com/${encodeURIComponent(path)}`] });
		const path = await hostile('hostile-files', {
			'modrinth.index.json': JSON.stringify({
				dependencies: { minecraft: '26.3' },
				files: [file('mods/../../../bin/evil.jar'), file('resourcepacks/../../options.zip'), file('/etc/x.jar')],
			}),
		});
		const { manifest } = await readPack(path, {});

		expect(manifest.mods.map(mod => mod.file)).toEqual(['evil.jar']);
		expect(manifest.resourcepacks.map(entry => entry.file)).toEqual(['options.zip']);
	});
});

describe('data packs that apply to every world', () => {
	const files = {
		'config/paxi/datapacks/paxi-dp.zip': 'paxi',
		'config/paxi/resourcepacks/paxi-rp.zip': 'paxi resources',
		'config/openloader/packs/open-dp.zip': 'open loader',
		'datapacks/global-dp.zip': 'global packs, data loader, global datapacks',
		'global_packs/required_data/old-dp.zip': 'older global packs',
	};
	const placedIn = async (gameDir, paths) =>
		Promise.all(paths.map(async path => [path, await Bun.file(join(gameDir, path)).exists()]));

	test('travel as files of an ender pack, a packwiz pack and an mrpack, and reach followers on update', async () => {
		const ender = await zip('global-ender', async staging => {
			await writeFile(
				join(staging, 'ender.pack.json'),
				JSON.stringify({ minecraft: '26.3', loader: 'fabric', mods: [] }),
			);

			for (const [path, text] of Object.entries(files)) {
				await mkdir(join(staging, path, '..'), { recursive: true });
				await writeFile(join(staging, path), text);
			}
		});
		const packwiz = await zip('global-packwiz', async staging => {
			await writeFile(
				join(staging, 'pack.toml'),
				'name = "W"\n[index]\nfile = "index.toml"\n[versions]\nminecraft = "26.3"\nfabric = "0.20.1"\n',
			);
			await writeFile(join(staging, 'index.toml'), '');

			for (const [path, text] of Object.entries(files)) {
				await mkdir(join(staging, path, '..'), { recursive: true });
				await writeFile(join(staging, path), text);
			}
		});
		const mrpack = await zip('global-mrpack', async staging => {
			await writeFile(
				join(staging, 'modrinth.index.json'),
				JSON.stringify({ dependencies: { minecraft: '26.3' }, files: [] }),
			);

			for (const [path, text] of Object.entries(files)) {
				await mkdir(join(staging, 'overrides', path, '..'), { recursive: true });
				await writeFile(join(staging, 'overrides', path), text);
			}
		});

		for (const [name, path] of [
			['ender', ender],
			['packwiz', packwiz],
			['mrpack', mrpack],
		]) {
			const gameDir = join(directory, `global-game-${name}`);

			await unpackInto(path, await readPack(path, {}), gameDir);

			expect({ name, placed: await placedIn(gameDir, Object.keys(files)) }).toEqual({
				name,
				placed: Object.keys(files).map(file => [file, true]),
			});
		}

		const gameDir = join(directory, 'global-game-update');
		const written = await unpackInto(ender, await readPack(ender, {}), gameDir);
		const recorded = await recordOverrides(gameDir, written);
		const changed = await zip('global-ender-2', async staging => {
			await writeFile(
				join(staging, 'ender.pack.json'),
				JSON.stringify({ minecraft: '26.3', loader: 'fabric', mods: [] }),
			);
			await mkdir(join(staging, 'datapacks'), { recursive: true });
			await writeFile(join(staging, 'datapacks', 'global-dp.zip'), 'a newer data pack');
			await writeFile(join(staging, 'datapacks', 'another-dp.zip'), 'a new one');
		});
		const update = await updateOverrides(changed, await readPack(changed, {}), gameDir, recorded);

		expect(update.written.toSorted()).toEqual(['datapacks/another-dp.zip', 'datapacks/global-dp.zip']);
		expect(await Bun.file(join(gameDir, 'datapacks', 'global-dp.zip')).text()).toBe('a newer data pack');
	});
});

describe("what a pack's files hold beside configs", () => {
	test('lays down the folders mods read from the game directory, and names what it leaves out', async () => {
		const carried = {
			'fancymenu_data/customization/menu.txt': 'menu',
			'journeymap/config/5.9/journeymap.core.config': 'map',
			'configureddefaults/options.txt': 'defaults',
			'tacz/custom/pack.zip': 'guns',
			'schematics/base.litematic': 'base',
			'CustomSkinLoader/CustomSkinLoader.json': 'skins',
			'resources/assets/x.json': 'resource',
			'local/ftb.snbt': 'local',
			'server.properties': 'motd=Ours',
		};
		const repository = {
			'README.md': 'readme',
			LICENSE: 'mit',
			'docs/guide.md': 'guide',
			'saves/World/level.dat': 'world',
		};
		const path = await zip('carried', async staging => {
			await writeFile(
				join(staging, 'ender.pack.json'),
				JSON.stringify({ minecraft: '26.3', loader: 'fabric', mods: [] }),
			);

			for (const [file, text] of Object.entries({ ...carried, ...repository })) {
				await mkdir(join(staging, file, '..'), { recursive: true });
				await writeFile(join(staging, file), text);
			}
		});
		const gameDir = join(directory, 'carried-game');
		const pack = await readPack(path, {});
		const written = await unpackInto(path, pack, gameDir);

		expect(written.toSorted()).toEqual(Object.keys(carried).toSorted());
		expect(pack.leftOut.toSorted()).toEqual(Object.keys(repository).toSorted());
		expect(leftOutLine(pack.leftOut)).toBe(
			'4 files the pack carries were left out, as ender lays down only what the game and its mods read: docs/, LICENSE, README.md, saves/',
		);
		expect(leftOutLine([])).toBeUndefined();
	});
});

describe("a packwiz pack's bundled jars", () => {
	test('are laid down when its index lists them, and no other jar in mods/', async () => {
		const path = await zip('wiz-jars', async staging => {
			await mkdir(join(staging, 'mods'), { recursive: true });
			await writeFile(
				join(staging, 'pack.toml'),
				'name = "W"\n[index]\nfile = "index.toml"\n[versions]\nminecraft = "26.3"\nfabric = "0.20.1"\n',
			);
			await writeFile(
				join(staging, 'index.toml'),
				'[[files]]\nfile = "mods/listed.jar"\nhash = "x"\n[[files]]\nfile = "config/a.json"\nhash = "y"\n',
			);
			await writeFile(join(staging, 'mods', 'listed.jar'), 'jar');
			await writeFile(join(staging, 'mods', 'stray.jar'), 'not listed');
			await mkdir(join(staging, 'config'), { recursive: true });
			await writeFile(join(staging, 'config', 'a.json'), '{}');
		});
		const gameDir = join(directory, 'wiz-jars-game');
		const pack = await readPack(path, {});
		const written = await unpackInto(path, pack, gameDir);

		expect(written.toSorted()).toEqual(['config/a.json', 'mods/listed.jar']);
		expect(pack.leftOut).toEqual(['mods/stray.jar']);
	});

	test("an ender pack's jars stay out, named", async () => {
		const path = await zip('ender-jars', async staging => {
			await writeFile(
				join(staging, 'ender.pack.json'),
				JSON.stringify({ minecraft: '26.3', loader: 'fabric', mods: [] }),
			);
			await mkdir(join(staging, 'mods'), { recursive: true });
			await writeFile(join(staging, 'mods', 'bundled.jar'), 'jar');
		});
		const pack = await readPack(path, {});

		expect(await unpackInto(path, pack, join(directory, 'ender-jars-game'))).toEqual([]);
		expect(pack.leftOut).toEqual(['mods/bundled.jar']);
	});
});

describe('a pack readme', () => {
	test('is laid into the game directory as README.md, and its newest copy wins over the last', async () => {
		const pack = join(directory, 'readme-pack.json');
		const gameDir = join(directory, 'readme-game');

		await writeFile(pack, '{}');
		await writeFile(readmeBeside(pack), '# The house\n\nNothing here punishes you for playing.\n');

		expect(await layReadme(pack, gameDir)).toEqual({ laid: true, changed: true });
		expect(await Bun.file(join(gameDir, 'README.md')).text()).toContain('Nothing here punishes you');
		expect(await layReadme(pack, gameDir, { laid: true })).toEqual({ laid: true, changed: false });

		await writeFile(readmeBeside(pack), '# The house\n\nWe moved to Minecraft 26.4.\n');

		expect(await layReadme(pack, gameDir, { laid: true })).toEqual({ laid: true, changed: true });
		expect(await Bun.file(join(gameDir, 'README.md')).text()).toContain('26.4');
	});

	test('it laid is taken back when the pack drops it, and one it never laid is left alone', async () => {
		const pack = join(directory, 'dropped-pack.json');
		const gameDir = join(directory, 'dropped-game');

		await writeFile(pack, '{}');
		await mkdir(gameDir, { recursive: true });
		await writeFile(join(gameDir, 'README.md'), 'the player wrote this');

		expect(await layReadme(pack, gameDir)).toEqual({ laid: false, changed: false });
		expect(await Bun.file(join(gameDir, 'README.md')).exists()).toBe(true);
		expect(await layReadme(pack, gameDir, { laid: true })).toEqual({ laid: false, changed: true });
		expect(await Bun.file(join(gameDir, 'README.md')).exists()).toBe(false);
	});

	test('is kept beside a pack file read alone, and a pack in an archive has none there', () => {
		expect(readmeBeside('/cache/packs/gist-abc.json')).toBe('/cache/packs/gist-abc.md');
		expect(readmeBeside('/packs/house.zip')).toBeUndefined();
	});
});
