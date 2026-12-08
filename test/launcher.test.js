import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { launcherMatches, launcherVersions } from '../src/server';
import { jar } from './jars';

let directory;

beforeAll(async () => {
	directory = await mkdtemp(join(tmpdir(), 'ender-launcher-'));
});

afterAll(async () => {
	await rm(directory, { recursive: true, force: true });
});

const instance = (minecraft, loader) => ({ name: 't', minecraft, loader: { type: 'fabric', version: loader } });

describe('a Fabric server launcher is kept only while it starts what the instance pins', () => {
	test('reads the versions the launcher was built for', async () => {
		const launcher = await jar(directory, {
			'install.properties': 'fabric-loader-version=0.19.5\ngame-version=26.3\n',
		});

		expect(await launcherVersions(launcher)).toEqual({ minecraft: '26.3', loader: '0.19.5' });
	});

	test('a launcher built for an older pinned loader is stale', () => {
		expect(launcherMatches({ minecraft: '26.3', loader: '0.19.5' }, instance('26.3', '0.20.1'))).toBe(false);
	});

	test('a launcher built for another game version is stale', () => {
		expect(launcherMatches({ minecraft: '26.2', loader: '0.20.1' }, instance('26.3', '0.20.1'))).toBe(false);
	});

	test('a launcher that matches the pin is kept', () => {
		expect(launcherMatches({ minecraft: '26.3', loader: '0.20.1' }, instance('26.3', '0.20.1'))).toBe(true);
	});

	test('any loader is kept when none is pinned', () => {
		expect(launcherMatches({ minecraft: '26.3', loader: '0.19.5' }, instance('26.3', undefined))).toBe(true);
	});

	test('a launcher that says nothing is kept', async () => {
		const launcher = await jar(directory, { 'META-INF/MANIFEST.MF': 'Manifest-Version: 1.0\n' });

		expect(launcherMatches(await launcherVersions(launcher), instance('26.3', '0.20.1'))).toBe(true);
	});
});
