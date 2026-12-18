import { mkdir, mkdtemp, readdir, readlink, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { crashReportSince, jvmCrashSince, scrubJvmCrashes } from '../src/launch';
import { chooseShaderPack, syncAssets } from '../src/mods/assets';
import { syncMods } from '../src/mods';
import { layReadme, readPack, readmeBeside, unpackInto, updateOverrides } from '../src/instance/pack';
import { placeServers } from '../src/instance/servers';
import { applyUndo } from '../src/instance/undo';
import { writeZip } from '../src/zipWriter';
import { jar as jarIn } from './jars';

let root;
let gameDir;
let outside;

beforeEach(async () => {
	root = await realpath(await mkdtemp(join(tmpdir(), 'ender-links-')));
	gameDir = join(root, 'game');
	outside = join(root, 'outside');

	await mkdir(gameDir, { recursive: true });
	await mkdir(outside, { recursive: true });
});

afterEach(async () => {
	await rm(root, { recursive: true, force: true });
});

/** A file outside the game folder a mod would want ender to write over, as ~/.bashrc, and the link it planted to it. */
const planted = async (inner, text = "the player's own\n") => {
	const target = join(outside, 'target');

	await writeFile(target, text);
	await mkdir(join(gameDir, inner, '..'), { recursive: true });
	await symlink(target, join(gameDir, inner));

	return target;
};

/** A folder outside the game folder, and a link in the game folder that a mod planted to it. */
const plantedFolder = async inner => {
	await mkdir(join(gameDir, inner, '..'), { recursive: true });
	await symlink(outside, join(gameDir, inner));
};

const pack = async entries => {
	const path = join(root, 'pack.mrpack');

	await Bun.write(
		path,
		writeZip(
			Object.entries({
				'modrinth.index.json': JSON.stringify({ dependencies: { minecraft: '26.3' }, files: [] }),
				...entries,
			}).map(([name, text]) => ({ name, bytes: new TextEncoder().encode(text) })),
		),
	);

	return path;
};

const REFUSED = /is a link.*ender writes nothing through a link in a game folder/;

// Windows makes a link only for an administrator or in developer mode, and a mod there runs with no sandbox at all.
describe.skipIf(process.platform === 'win32')('a link a mod planted in the game folder', () => {
	test("is not written through when a pack's readme is laid", async () => {
		const target = await planted('README.md');
		const path = join(root, 'pack.json');

		await writeFile(path, '{}');
		await writeFile(readmeBeside(path), '# The house\n');

		await expect(layReadme(path, gameDir)).rejects.toThrow(REFUSED);
		expect(await Bun.file(target).text()).toBe("the player's own\n");
		expect(await readlink(join(gameDir, 'README.md'))).toBe(target);
	});

	test("is not written through when a pack's servers are placed", async () => {
		const target = await planted('servers.dat');

		await expect(placeServers(gameDir, [{ name: 'Home', address: 'home.example.net' }])).rejects.toThrow(REFUSED);
		expect(await Bun.file(target).text()).toBe("the player's own\n");
	});

	test("is not written through by a pack's files, on import and on update", async () => {
		await plantedFolder('config');

		const path = await pack({ 'overrides/config/mod.json': '{"fov":110}' });
		const read = await readPack(path, {});

		await expect(unpackInto(path, read, gameDir)).rejects.toThrow(REFUSED);
		await expect(updateOverrides(path, read, gameDir, {})).rejects.toThrow(REFUSED);
		expect(await readdir(outside)).toEqual([]);
	});

	test("is not written through by a pack's file named as the link itself", async () => {
		const target = await planted('options.txt');
		const path = await pack({ 'overrides/options.txt': 'fov:110\n' });

		await expect(updateOverrides(path, await readPack(path, {}), gameDir, {})).rejects.toThrow(REFUSED);
		expect(await Bun.file(target).text()).toBe("the player's own\n");
	});

	test('is not written through when mods are installed, as the mods folder or as a jar in it', async () => {
		const jar = join(root, 'alpha.jar');

		await writeFile(jar, 'alpha');
		await plantedFolder('mods');

		const sync = () =>
			syncMods({
				entries: [{ source: 'local', path: jar }],
				modsDir: join(gameDir, 'mods'),
				lock: { mods: [] },
				context: {},
				withDependencies: false,
			});

		await expect(sync()).rejects.toThrow(REFUSED);
		expect(await readdir(outside)).toEqual([]);

		await rm(join(gameDir, 'mods'));

		const target = await planted('mods/alpha.jar');
		const result = await sync();

		expect(result.failures.map(({ error }) => error.message)).toEqual([expect.stringMatching(REFUSED)]);
		expect(await Bun.file(target).text()).toBe("the player's own\n");
	});

	test('is not written through when a copy of a mod ender installs is moved aside', async () => {
		const fabricJar = async path => {
			await writeFile(
				path,
				await Bun.file(await jarIn(root, { 'fabric.mod.json': '{"id":"alpha","version":"1"}' })).bytes(),
			);
		};

		await mkdir(join(gameDir, 'mods'), { recursive: true });
		await fabricJar(join(gameDir, 'mods', 'alpha-copied.jar'));
		await fabricJar(join(root, 'alpha.jar'));
		await plantedFolder('mods-displaced');

		await expect(
			syncMods({
				entries: [{ source: 'local', path: join(root, 'alpha.jar') }],
				modsDir: join(gameDir, 'mods'),
				lock: { mods: [] },
				context: {},
				withDependencies: false,
			}),
		).rejects.toThrow(REFUSED);
		expect(await readdir(outside)).toEqual([]);
	});

	test('is not written through when an undo puts mods back', async () => {
		await plantedFolder('mods');

		await expect(
			applyUndo({ name: 'survival', gameDir }, { mods: [] }, { missing: [], state: { lock: { mods: [] } } }),
		).rejects.toThrow(REFUSED);
		expect(await readdir(outside)).toEqual([]);
	});

	test('is not written through when a shader pack is chosen for Iris', async () => {
		await plantedFolder('config');
		await expect(chooseShaderPack(gameDir, 'complementary.zip')).rejects.toThrow(REFUSED);
		expect(await readdir(outside)).toEqual([]);
	});

	test('is not written through when resource packs are installed and turned on', async () => {
		const resolve = async entry => ({ version: '1', file: { filename: `${entry.id}.zip`, url: 'https://x/a.zip' } });
		const fetchFile = async ({ path }) => {
			await mkdir(join(path, '..'), { recursive: true });
			await writeFile(path, 'zip');
		};
		const manifest = { gameDir, resourcepacks: [{ source: 'modrinth', id: 'faithful' }] };

		await plantedFolder('resourcepacks');
		await expect(syncAssets({ manifest, lock: {}, context: {}, resolve, fetchFile })).rejects.toThrow(REFUSED);
		expect(await readdir(outside)).toEqual([]);

		await rm(join(gameDir, 'resourcepacks'));

		const target = await planted('options.txt');

		await expect(syncAssets({ manifest, lock: {}, context: {}, resolve, fetchFile })).rejects.toThrow(REFUSED);
		expect(await Bun.file(target).text()).toBe("the player's own\n");
	});

	test("is not read or rewritten as a JVM crash file when the account's token is taken out of them", async () => {
		const token = 'eyJhbGciOiJIUzI1NiJ9.token';
		const target = await planted('hs_err_pid42.log', `export TOKEN=${token}\n`);

		await scrubJvmCrashes(gameDir, Date.now() - 60_000, [token]);

		expect(await Bun.file(target).text()).toBe(`export TOKEN=${token}\n`);
	});

	test('is not taken for a crash report or a JVM crash file, which ender crash reads and --share sends', async () => {
		const since = Date.now() - 60_000;

		await planted('hs_err_pid42.log');
		await mkdir(join(gameDir, 'crash-reports'), { recursive: true });
		await symlink(join(outside, 'target'), join(gameDir, 'crash-reports', 'crash-2026-12-18.txt'));

		expect(await crashReportSince(gameDir, since)).toBeUndefined();
		expect(await jvmCrashSince(gameDir, since)).toBeUndefined();

		await rm(join(gameDir, 'crash-reports'), { recursive: true });
		await writeFile(join(outside, 'crash-2026-12-18.txt'), "a file of the player's");
		await plantedFolder('crash-reports');

		expect(await crashReportSince(gameDir, since)).toBeUndefined();
	});
});
