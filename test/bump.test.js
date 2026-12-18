import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { history } from '../src/commands/crash';
import { bump, info_ } from '../src/commands/instances';
import { syncInstance, update } from '../src/commands/mods';
import { undo } from '../src/commands/undo';
import * as instances from '../src/instance';
import { withFetch } from './fetch';

let home;
let previous;

beforeEach(async () => {
	home = await mkdtemp(join(tmpdir(), 'ender-bump-'));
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
		return { code: await work(), lines: lines.join('\n') };
	} finally {
		[console.log, console.warn, console.error] = saved;
	}
};

/** Modrinth as far as these tests ask it: each project's build for each game version, and the jars. */
const modrinth = builds => requested => {
	const url = new URL(requested);

	if (url.hostname === 'piston-meta.mojang.com') {
		return Response.json({ latest: { release: '26.4' }, versions: [{ id: '26.3' }, { id: '26.4' }] });
	}

	if (url.hostname === 'cdn.modrinth.com') return new Response(url.pathname.slice(1));
	if (url.hostname !== 'api.modrinth.com') return undefined;

	const [, project] = url.pathname.match(/^\/v2\/project\/([^/]+)\/version$/) ?? [];
	const [minecraft] = JSON.parse(url.searchParams.get('game_versions') ?? '[]');
	const version = builds[project]?.[minecraft];

	if (!project) return undefined;
	if (!version) return Response.json([]);

	return Response.json([
		{
			id: `${project}-${version}`,
			name: `${project} ${version}`,
			version_number: version,
			version_type: 'release',
			date_published: '2026-12-01T00:00:00Z',
			files: [
				{
					primary: true,
					url: `https://cdn.modrinth.com/${project}-${version}.jar`,
					filename: `${project}-${version}.jar`,
				},
			],
			dependencies: [],
		},
	]);
};

const offline = () => {
	throw new TypeError('Unable to connect');
};

const jars = async () => (await readdir(join(home, 'instances', 'survival', 'game', 'mods'))).sort();

const survival = async builds => {
	const manifest = await instances.create('survival', {
		minecraft: '26.3',
		loader: { type: 'vanilla' },
		mods: [
			{ source: 'modrinth', id: 'sodium' },
			{ source: 'modrinth', id: 'old' },
		],
	});

	await said(() => withFetch(modrinth(builds), () => syncInstance(manifest, {})));

	return manifest;
};

describe('ender bump', () => {
	test('stays where it is while a mod has no build for the version, and says --force sets it aside', async () => {
		const builds = { sodium: { 26.3: '0.6.0', 26.4: '0.7.0' }, old: { 26.3: '1.0' } };

		await survival(builds);

		const { code, lines } = await said(() =>
			withFetch(modrinth(builds), () => bump({ positionals: ['26.4'], flags: { instance: 'survival' } })),
		);

		expect(code).toBe(1);
		expect(lines).toContain('mr:old');
		expect(lines).toContain('sets them aside');
		expect((await instances.read('survival')).minecraft).toBe('26.3');
		expect(await jars()).toEqual(['old-1.0.jar', 'sodium-0.6.0.jar']);
	});

	test('--force moves the instance and its mods, setting aside and naming each mod with no build', async () => {
		const builds = { sodium: { 26.3: '0.6.0', 26.4: '0.7.0' }, old: { 26.3: '1.0' } };

		await survival(builds);

		const { code, lines } = await said(() =>
			withFetch(modrinth(builds), () => bump({ positionals: ['26.4'], flags: { instance: 'survival', force: true } })),
		);

		expect(code).toBe(0);
		expect(lines).toContain('set aside');
		expect(lines).toContain('mr:old');

		const manifest = await instances.read('survival');

		expect(manifest.minecraft).toBe('26.4');
		expect(manifest.mods).toEqual([
			{ source: 'modrinth', id: 'sodium' },
			{ source: 'modrinth', id: 'old', setAside: true },
		]);
		expect(await jars()).toEqual(['sodium-0.7.0.jar']);
		expect((await said(() => info_({ positionals: ['survival'], flags: {} }))).lines).toContain(
			'set aside  mr:old, with no build for 26.4',
		);

		const { lines: listed } = await said(() => history({ positionals: ['survival'], flags: {} }));

		expect(listed).toContain('Minecraft 26.3 -> 26.4');
		expect(listed).toContain('- mr:old 1.0');
	});

	test('one ender undo takes a forced move back to the old version, with the mods it set aside', async () => {
		const builds = { sodium: { 26.3: '0.6.0', 26.4: '0.7.0' }, old: { 26.3: '1.0' } };

		await survival(builds);
		await said(() =>
			withFetch(modrinth(builds), () => bump({ positionals: ['26.4'], flags: { instance: 'survival', force: true } })),
		);

		const { code } = await said(() => withFetch(offline, () => undo({ positionals: ['survival'], flags: {} })));
		const manifest = await instances.read('survival');

		expect(code).toBe(0);
		expect(manifest.minecraft).toBe('26.3');
		expect(manifest.mods.map(entry => entry.setAside)).toEqual([undefined, undefined]);
		expect(await jars()).toEqual(['old-1.0.jar', 'sodium-0.6.0.jar']);
	});

	test('an update brings back a mod set aside once it has a build', async () => {
		const builds = { sodium: { 26.3: '0.6.0', 26.4: '0.7.0' }, old: { 26.3: '1.0' } };

		await survival(builds);
		await said(() =>
			withFetch(modrinth(builds), () => bump({ positionals: ['26.4'], flags: { instance: 'survival', force: true } })),
		);

		builds.old['26.4'] = '1.1';

		const { code, lines } = await said(() =>
			withFetch(modrinth(builds), () => update({ positionals: [], flags: { instance: 'survival' } })),
		);

		expect(code).toBe(0);
		expect(lines).toContain('mr:old');
		expect((await instances.read('survival')).mods).toEqual([
			{ source: 'modrinth', id: 'sodium' },
			{ source: 'modrinth', id: 'old' },
		]);
		expect(await jars()).toEqual(['old-1.1.jar', 'sodium-0.7.0.jar']);
	});

	test('a held mod is let go as the instance moves, as its build is for the version it leaves', async () => {
		const builds = { sodium: { 26.3: '0.6.0', 26.4: '0.7.0' }, old: { 26.3: '1.0', 26.4: '1.1' } };
		const manifest = await survival(builds);

		manifest.mods[0] = { ...manifest.mods[0], version: '0.6.0', hold: true };
		await instances.write(manifest);

		const { code, lines } = await said(() =>
			withFetch(modrinth(builds), () => bump({ positionals: ['26.4'], flags: { instance: 'survival' } })),
		);

		expect(code).toBe(0);
		expect(lines).toContain('no longer held');
		expect((await instances.read('survival')).mods[0]).toEqual({ source: 'modrinth', id: 'sodium' });
		expect(await jars()).toEqual(['old-1.1.jar', 'sodium-0.7.0.jar']);
	});
});
