import { mkdir, mkdtemp, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { loaderRanges, loaderTheModsNeed } from '../src/mods/loaderFloor';
import { jar } from './jars';

let directory;

beforeAll(async () => {
	directory = await mkdtemp(join(tmpdir(), 'ender-loader-'));
});

afterAll(async () => {
	await rm(directory, { recursive: true, force: true });
});

// Newest first, as Fabric's meta lists them
const published = [
	{ loader: { version: '0.21.0', stable: false } },
	{ loader: { version: '0.20.2', stable: true } },
	{ loader: { version: '0.20.1', stable: true } },
	{ loader: { version: '0.20.0', stable: false } },
	{ loader: { version: '0.19.5', stable: false } },
];

describe('an instance whose mods ask for a newer loader than it pins', () => {
	test('moves to the oldest stable version they all accept', () => {
		const ranges = [
			{ file: 'a.jar', range: '>=0.20.1' },
			{ file: 'b.jar', range: '>=0.16.0' },
		];

		expect(loaderTheModsNeed('0.19.5', ranges, published)).toBe('0.20.1');
	});

	test('stays where it is when its pin already suits every mod', () => {
		expect(loaderTheModsNeed('0.20.1', [{ file: 'a.jar', range: '>=0.20.1' }], published)).toBeUndefined();
	});

	test('takes an unstable version only when no stable one suits them', () => {
		expect(loaderTheModsNeed('0.19.5', [{ file: 'a.jar', range: '>=0.21.0' }], published)).toBe('0.21.0');
	});

	test('leaves the pin alone when nothing published suits them, for the loader to say why', () => {
		expect(loaderTheModsNeed('0.19.5', [{ file: 'a.jar', range: '>=0.30.0' }], published)).toBeUndefined();
	});

	test('leaves an unpinned instance alone, which takes the newest anyway', () => {
		expect(loaderTheModsNeed(undefined, [{ file: 'a.jar', range: '>=0.20.1' }], published)).toBeUndefined();
	});
});

describe('what a mods folder asks of its loader', () => {
	test('reads each jar the loader range it narrows to, and passes over jars that ask nothing', async () => {
		const mods = join(directory, 'mods');

		await mkdir(mods, { recursive: true });

		const needy = await jar(directory, {
			'fabric.mod.json': JSON.stringify({
				schemaVersion: 1,
				id: 'needy',
				version: '1.0.0',
				depends: { fabricloader: '>=0.20.1' },
			}),
		});
		const easy = await jar(directory, {
			'fabric.mod.json': JSON.stringify({
				schemaVersion: 1,
				id: 'easy',
				version: '1.0.0',
				depends: { fabricloader: '*' },
			}),
		});

		await rename(needy, join(mods, 'needy.jar'));
		await rename(easy, join(mods, 'easy.jar'));

		expect(await loaderRanges(mods, 'fabricloader')).toEqual([{ file: 'needy.jar', range: '>=0.20.1' }]);
	});
});
