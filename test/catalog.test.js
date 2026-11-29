import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test';

import { parseModSpec, refineModSpec } from '../src/commands/context';
import {
	ESTABLISHED,
	KNOWN_SCHEMA,
	checkShape,
	claimantsOf,
	fit,
	forgetLoaded,
	fromProviders,
	indexBase,
	knownBad,
	providers as loadProviders,
	record as loadRecord,
	listing as loadListing,
	providerOf,
	requiredIds,
} from '../src/mods/catalog';
import { RESOLVE_CONCURRENCY, resolveAll } from '../src/mods';
import { standing } from '../src/mods/rank';
import { hosted, resolveFromRecord, search } from '../src/mods/indexed';
import { rank } from '../src/mods/rank';
import { authorsOf, readAhead, refuseUnplaced } from '../src/commands/mods';
import { jar as jarIn } from './jars';

const mod = (id, extra) => ({
	loader: 'fabric',
	id,
	name: id,
	minecraft: '~26.3',
	depends: [],
	provides: [],
	...extra,
});

const entry = (repo, mods, extra) => ({
	repo,
	stars: 1,
	description: '',
	targets: mods.map(({ loader, minecraft }) => ({ loader, minecraft })),
	latest: { tag: '1', mods, provides: mods.flatMap(item => item.provides), capabilities: [] },
	...extra,
});

const asset = (name, mods, extra) => ({
	id: 1,
	name,
	url: `https://example.invalid/${name}`,
	size: 1,
	sha256: 'ab',
	mods,
	...extra,
});

const release = (tag, assets, extra) => ({
	tag,
	published: '2026-10-01T00:00:00Z',
	prerelease: false,
	assets,
	...extra,
});

let index;
let disguised;

const listing = [
	entry(
		'FabricMC/fabric-api',
		[mod('fabric-api', { provides: ['fabric-api-base', 'fabric-screen-api-v1', 'fabric-key-mapping-api-v1'] })],
		{ stars: 3000 },
	),
	entry('TerraformersMC/ModMenu', [mod('modmenu', { name: 'Mod Menu', provides: ['fabric-api-base'] })], {
		stars: 600,
		description: 'A menu for mods',
	}),
	entry('a/backpacks', [mod('backpacks', { name: 'Backpacks', minecraft: '~26.1' })], {
		stars: 50,
		description: 'Carry more',
	}),
	entry('b/old', [mod('old-backpacks')], { archived: true }),
	entry('lib/core', [mod('core-lib')], { host: 'gitlab', stars: ESTABLISHED }),
	entry('x/fast-client', [mod('sodium', { name: 'Sodium' })], { stars: 0 }),
	entry('h/helpers', [mod('h-helpers')], { stars: 0 }),
	entry('b/fabric', [mod('legacy-fabric-api', { name: 'Legacy Fabric API' })], { stars: 80 }),
];

beforeAll(async () => {
	index = await mkdtemp(join(tmpdir(), 'ender-catalog-'));

	await mkdir(index, { recursive: true });
	await Bun.write(join(index, 'search.json'), JSON.stringify(listing));

	disguised = join(index, 'disguised');
	await Bun.write(
		join(disguised, 'search.json'),
		JSON.stringify([
			entry('FabricMC/fabric-api', [mod('fabric-api', { name: 'Fabric API' })], { stars: 3000 }),
			entry('x/client', [mod('fabric', { name: 'Fabric API' }), mod('vhx', { name: 'Client' })], { stars: 6 }),
			entry('y/client', [mod('fabric-api', { name: 'Fabric API' })], { stars: 1 }),
		]),
	);
});

afterAll(async () => {
	await rm(index, { recursive: true, force: true });
});

describe('the index catalog', () => {
	test('fit is exact, unknown or none', () => {
		expect(fit([mod('a')], { minecraft: '26.3', loader: 'fabric' })).toBe(2);
		expect(fit([mod('a', { minecraft: 'whatever' })], { minecraft: '26.3', loader: 'fabric' })).toBe(1);
		expect(fit([mod('a')], { minecraft: '26.4', loader: 'fabric' })).toBe(0);
		expect(fit([mod('a')], { minecraft: '26.3', loader: 'neoforge' })).toBe(0);
	});

	// Quilt loads Fabric mods as its own.
	test('a fabric jar fits a quilt instance', () => {
		expect(fit([mod('a')], { minecraft: '26.3', loader: 'quilt' })).toBe(2);
	});

	test('a dependency goes to the repository whose own mod has that id', () => {
		expect(providerOf('modmenu', listing).repo).toBe('TerraformersMC/ModMenu');
	});

	// ModMenu carries fabric-api-base inside its own jar; Fabric API is still where it comes from.
	test('a bundled module is credited to the release that provides the most', () => {
		expect(providerOf('fabric-api-base', listing).repo).toBe('FabricMC/fabric-api');
		expect(providerOf('nobody-has-this', listing)).toBeUndefined();
	});

	test('only a repository with a release for the instance answers for what it requires', () => {
		const port = entry('q/fabric-api', [mod('fabric-api', { loader: 'quilt' })], { stars: 5000 });
		const both = [...listing, port];

		expect(providerOf('fabric-api', both).repo).toBe('q/fabric-api');
		expect(providerOf('fabric-api', both, undefined, { loader: 'fabric' }).repo).toBe('FabricMC/fabric-api');
		expect(providerOf('backpacks', listing, undefined, { minecraft: '26.3' })).toBeUndefined();
	});

	test("a fork keeping another mod's id does not answer for it, and an id shortening its own name does", () => {
		const fork = entry('s/gitmatica', [mod('litematica', { name: 'Gitmatica' })], { stars: 98 });
		const shortened = entry('t/In-Game-Account-Switcher', [mod('ias', { name: 'In-Game Account Switcher' })], {
			stars: 131,
		});
		const both = [...listing, fork, shortened];

		expect(providerOf('litematica', both)).toBeUndefined();
		expect(providerOf('ias', both).repo).toBe('t/In-Game-Account-Switcher');
	});

	// minecraft-access carries Cloth Config and Fabric API in its jar, and has the stars to be trusted
	test('a jar carrying a mod it is not named for does not answer for that mod', () => {
		const carrier = entry('m/access', [mod('minecraft_access', { provides: ['cloth-config', 'fabric-api-base'] })], {
			stars: 95,
		});

		expect(providerOf('cloth-config', [...listing, carrier])).toBeUndefined();
		expect(providerOf('fabric-api-base', [...listing, carrier]).repo).toBe('FabricMC/fabric-api');
	});

	test('a mod id claimed only by a repository nobody has vouched for names nothing', () => {
		expect(providerOf('sodium', listing)).toBeUndefined();
		expect(providerOf('sodium', listing, { repo: 'IrisShaders/Iris' })).toBeUndefined();
	});

	test("an author's own library is trusted by their other mods, however new", () => {
		expect(providerOf('h-helpers', listing, { repo: 'h/m' }).repo).toBe('h/helpers');
		expect(providerOf('h-helpers', listing, { host: 'gitlab', repo: 'h/m' })).toBeUndefined();
	});

	test('a new repository is trusted when its owner has an established one', () => {
		const fresh = entry('a/new-library', [mod('new-library')], { stars: 0 });
		const stranger = entry('nobody/new-library', [mod('other-library')], { stars: 0 });
		const both = [...listing, fresh, stranger];

		expect(providerOf('new-library', both, { repo: 'x/mod' }).repo).toBe('a/new-library');
		expect(providerOf('other-library', both, { repo: 'x/mod' })).toBeUndefined();
		expect(rank(both, 'new library')[0]).toMatchObject({ unproven: '', author: 'a/backpacks' });
		expect(rank(both, 'other library')[0].unproven).toContain('no repository with');
		expect(rank(both, 'backpacks', { minecraft: '26.1' })[0].author).toBe('');
		expect(rank(listing, 'backpacks', { minecraft: '26.1' })[0].author).toBe('');
	});

	test('what a jar needs is neither the platform nor what it carries', () => {
		const mods = [
			mod('travelbag', {
				depends: ['fabricloader', 'minecraft', 'java', 'fabric-api', 'fabric-permissions-api-v0'],
				provides: ['fabric-permissions-api-v0'],
			}),
		];

		expect(requiredIds(mods)).toEqual(['fabric-api']);
	});
});

// Fabric Loader carries mixinextras-fabric in its own jar, as Quilt, Forge and NeoForge carry theirs: lithium's
// "mixinextras >=0.5.5" is the loader's to answer.
test('a requirement the loader itself carries is not a mod to fetch', () => {
	expect(requiredIds([mod('lithium', { depends: ['fabricloader', 'minecraft', 'mixinextras'] })])).toEqual([]);
});

describe('claimants of a mod id', () => {
	test('are worked out once a listing, and each caller has its own list to keep', () => {
		const first = claimantsOf('fabric-api-base', listing);

		first.length = 0;

		expect(claimantsOf('fabric-api-base', listing).map(({ repo }) => repo)).toEqual(['FabricMC/fabric-api']);
		expect(claimantsOf('fabric-api-base', listing, { minecraft: '26.1' })).toEqual([]);
	});
});

describe('resolving from an index record', () => {
	const context = () => ({ minecraft: '26.3', loader: 'fabric', index });

	test('takes the release whose jar declares the instance, with the hash and dependencies the index holds', async () => {
		const record = {
			releases: [
				release('2.0', [asset('modmenu-2.0.jar', [mod('modmenu', { minecraft: '~26.4' })])]),
				release('1.0', [
					asset('modmenu-1.0.jar', [mod('modmenu', { depends: ['fabric-screen-api-v1', 'minecraft'] })]),
				]),
			],
		};
		const resolved = await resolveFromRecord(record, { source: 'github', id: 'TerraformersMC/ModMenu' }, context());

		expect(resolved.version).toBe('1.0');
		expect(resolved.file).toEqual({
			filename: 'modmenu-1.0.jar',
			url: 'https://example.invalid/modmenu-1.0.jar',
			checksum: { algorithm: 'sha256', value: 'ab' },
			size: 1,
		});
		expect(resolved.dependencies).toEqual([{ source: 'github', id: 'FabricMC/fabric-api' }]);
	});

	test("places dependencies by the index's providers.json when it publishes one, rather than its listing", async () => {
		const published = await mkdtemp(join(tmpdir(), 'ender-providers-'));

		// A listing that would place the dependency elsewhere, to show which file answered
		await Bun.write(join(published, 'search.json'), JSON.stringify(listing));
		await Bun.write(
			join(published, 'providers.json'),
			JSON.stringify({
				repositories: [
					{ host: 'github', repo: 'Other/screen-lib', stars: 500, targets: [{ loader: 'fabric', minecraft: '~26.3' }] },
				],
				ids: { 'fabric-screen-api-v1': [0] },
			}),
		);

		try {
			forgetLoaded();

			const record = {
				releases: [
					release('1.0', [
						asset('modmenu-1.0.jar', [mod('modmenu', { depends: ['fabric-screen-api-v1', 'minecraft'] })]),
					]),
				],
			};
			const resolved = await resolveFromRecord(
				record,
				{ source: 'github', id: 'TerraformersMC/ModMenu' },
				{ ...context(), index: published },
			);

			expect(resolved.dependencies).toEqual([{ source: 'github', id: 'Other/screen-lib' }]);
		} finally {
			forgetLoaded();
			await rm(published, { recursive: true, force: true });
		}
	});

	test('a declared match beats a range that cannot be read, even an older one', async () => {
		const record = {
			releases: [
				release('2.0', [asset('m-2.0.jar', [mod('m', { minecraft: 'unreadable' })])], {
					published: '2026-10-05T00:00:00Z',
				}),
				release('1.0', [asset('m-1.0.jar', [mod('m')])]),
			],
		};

		expect((await resolveFromRecord(record, { source: 'github', id: 'a/m' }, context())).version).toBe('1.0');
	});

	test('a jar that declares no game version is judged by the one its name gives', async () => {
		const record = {
			releases: [
				release('mc1.21-0.5.11', [asset('sodium-fabric-0.5.11+mc1.21.jar', [mod('sodium', { minecraft: '1.21.x' })])]),
				release('mc1.20.3-0.5.5', [
					asset('sodium-fabric-mc1.20.3-0.5.5.jar', [mod('sodium', { minecraft: undefined })]),
				]),
			],
		};

		expect(await resolveFromRecord(record, { source: 'github', id: 'CaffeineMC/sodium' }, context())).toBeUndefined();
		expect(
			(
				await resolveFromRecord(
					record,
					{ source: 'github', id: 'CaffeineMC/sodium' },
					{ ...context(), minecraft: '1.20.3' },
				)
			).version,
		).toBe('mc1.20.3-0.5.5');
	});

	test('one with neither range nor name is taken only from a repository that never declares a version', async () => {
		const undeclared = name => asset(name, [mod('m', { minecraft: undefined })]);
		const library = { releases: [release('1.0', [undeclared('lib-1.0.jar')])] };
		const stale = {
			releases: [
				release('2.0', [asset('m-2.0.jar', [mod('m', { minecraft: '~26.2' })])]),
				release('1.0', [undeclared('m-1.0.jar')]),
			],
		};

		expect((await resolveFromRecord(library, { source: 'github', id: 'a/lib' }, context())).version).toBe('1.0');
		expect(await resolveFromRecord(stale, { source: 'github', id: 'a/m' }, context())).toBeUndefined();
	});

	test('picks the jar for the instance loader out of a multiloader release', async () => {
		const record = {
			releases: [
				release('1.0', [
					asset('m-neoforge-1.0.jar', [mod('m', { loader: 'neoforge', minecraft: '[26.3,26.4)' })]),
					asset('m-fabric-1.0.jar', [mod('m')]),
				]),
			],
		};

		expect((await resolveFromRecord(record, { source: 'github', id: 'a/m' }, context())).file.filename).toBe(
			'm-fabric-1.0.jar',
		);
	});

	test('skips jars that failed, are gone, or do not match the asset pattern', async () => {
		const record = {
			releases: [
				release('1.0', [
					asset('m-broken.jar', undefined, { error: 'download answered 502' }),
					asset('m-gone.jar', [mod('m')], { gone: '2026-10-02' }),
					asset('m-extra.jar', [mod('m')]),
					asset('m.jar', [mod('m')]),
				]),
			],
		};

		expect(
			(await resolveFromRecord(record, { source: 'github', id: 'a/m', asset: '^m\\.jar$' }, context())).file.filename,
		).toBe('m.jar');
	});

	test('nothing fitting leaves it to the GitHub API', async () => {
		const record = { releases: [release('1.0', [asset('m.jar', [mod('m', { minecraft: '~26.1' })])])] };

		expect(await resolveFromRecord(record, { source: 'github', id: 'a/m' }, context())).toBeUndefined();
	});

	test('refuses a jar listed as known bad', async () => {
		const record = { releases: [release('1.0', [asset('m.jar', [mod('m')], { knownBad: 'carries a stealer' })])] };

		await expect(resolveFromRecord(record, { source: 'github', id: 'a/m' }, context())).rejects.toThrow(
			'known bad: carries a stealer',
		);
	});

	test('says when the jar was replaced after it was published, and when a dependency has no home', async () => {
		const record = {
			releases: [
				release('1.0', [
					asset('m.jar', [mod('m', { depends: ['mystery-lib'] })], {
						replaced: [{ id: 0, sha256: 'old', until: '2026-10-03' }],
					}),
				]),
			],
		};
		const warned = spyOn(console, 'warn').mockImplementation(() => {});

		try {
			const resolved = await resolveFromRecord(record, { source: 'github', id: 'a/m' }, context());

			expect(warned.mock.calls.map(([line]) => line)).toContain(
				'!! github:a/m 1.0 m.jar was replaced after it was published; the earlier jar was seen until 2026-10-03',
			);
			expect(resolved.unplaced).toEqual([{ modId: 'mystery-lib', claimants: [] }]);
		} finally {
			warned.mockRestore();
		}
	});

	test('still resolves a repository its host no longer has, so an installed copy keeps working, and says so', async () => {
		const record = { gone: '2026-10-25', releases: [release('1.0', [asset('m.jar', [mod('m')])])] };
		const warned = spyOn(console, 'warn').mockImplementation(() => {});

		try {
			expect((await resolveFromRecord(record, { source: 'github', id: 'a/m' }, context())).version).toBe('1.0');
			expect(warned.mock.calls.map(([line]) => line)).toContain(
				'!! github:a/m was deleted or made private on GitHub (seen 2026-10-25); a copy already installed keeps working, but it cannot be downloaded again or updated',
			);
		} finally {
			warned.mockRestore();
		}
	});
});

describe('searching the index', () => {
	test('matches ids and names before descriptions, and leaves out what does not fit or is archived', async () => {
		const hits = await search('backpacks', { index, minecraft: '26.1', loader: 'fabric' });

		expect(hits.map(hit => hit.id)).toEqual(['a/backpacks']);
		expect(await search('backpacks', { index, minecraft: '26.3', loader: 'fabric' })).toEqual([]);
	});

	test('a repository without a description is listed by its summary', async () => {
		const summarized = join(index, 'summarized');

		await Bun.write(
			join(summarized, 'search.json'),
			JSON.stringify([entry('s/quiet', [mod('quiet')], { summary: { text: 'Ships you can walk on', from: 'jar' } })]),
		);

		expect((await search('quiet', { index: summarized }))[0].description).toBe('Ships you can walk on');
	});

	test("a repository's summary is searched where it has no description", () => {
		const summarized = entry('s/summarized', [mod('quiet')], {
			summary: { text: 'Ships you can walk on', from: 'readme' },
		});

		expect(rank([...listing, summarized], 'walk ships').map(({ entry: found }) => found.repo)).toEqual([
			's/summarized',
		]);
	});

	test("a theme the index gave a repository finds it, above a word in another's description", () => {
		const themed = entry('t/boats', [mod('boats')], { tags: ['ship', 'sail'] });
		const described = entry('d/other', [mod('other')], { description: 'Not ships, but trains' });

		expect(rank([described, themed], 'ships').map(({ entry: found }) => found.repo)).toEqual(['t/boats', 'd/other']);
	});

	test('equal matches are ordered by how far they are relied on, not by stars alone', () => {
		const now = Date.parse('2026-10-27T00:00:00Z');
		const released = when => ({ tag: '1', published: when, mods: [mod('x')], provides: [], capabilities: [] });
		const starred = entry('a/starred', [mod('x')], { stars: 40, latest: released('2023-01-01T00:00:00Z') });
		const relied = entry('b/relied', [mod('x')], { stars: 10, usedBy: 12, latest: released('2026-09-01T00:00:00Z') });

		expect(standing(relied, now)).toBeGreaterThan(standing(starred, now));
		expect(standing(entry('c/none', [mod('x')], { stars: 0, latest: { mods: [] } }), now)).toBe(0);
	});

	test('every word of the query has to land somewhere', async () => {
		expect((await search('menu mods', { index })).map(hit => hit.id)).toEqual(['TerraformersMC/ModMenu']);
		expect(await search('menu banana', { index })).toEqual([]);
	});

	test('the whole query naming a mod outranks a word of it naming another', async () => {
		expect((await search('fabric api', { index })).map(hit => hit.id)).toEqual(['FabricMC/fabric-api', 'b/fabric']);
		expect((await search('mod menu', { index }))[0].id).toBe('TerraformersMC/ModMenu');
	});

	test("a copy of an established mod's id or name ranks below it, and says whose it is", async () => {
		const hits = await search('fabric api', { index: disguised });

		expect(hits.map(hit => hit.id)).toEqual(['FabricMC/fabric-api', 'x/client', 'y/client']);
		expect(hits[1].note).toContain('declares the name "Fabric API", as FabricMC/fabric-api does');
		expect(hits[2].note).toContain('declares "fabric-api", as FabricMC/fabric-api does');
		expect(hits[0].note).not.toContain('declares');
	});

	test('what a listing says an entry shares is taken as it is', () => {
		const listed = listing.map(item =>
			item.repo === 'b/fabric' ? { ...item, shares: 'declares "x", as y/x does' } : item,
		);

		expect(rank(listed, 'legacy fabric api')[0].sharing).toBe('declares "x", as y/x does');
		expect(rank(listing, 'legacy fabric api')[0].sharing).toBe('');
	});

	test('a mod no established repository declares says so when the query names it', async () => {
		const [hit] = await search('sodium', { index });

		expect(hit.id).toBe('x/fast-client');
		expect(hit.note).toContain(`no repository with ${ESTABLISHED} stars or more declares "Sodium"`);
		expect((await search('fabric api', { index }))[0].note).not.toContain('declares');
		expect((await search('fast', { index }))[0].note).not.toContain('declares');
	});

	test('with no query, everything that fits answers, by stars', () => {
		expect(rank(listing, '', { minecraft: '26.1' }).map(({ entry }) => entry.repo)).toEqual(['a/backpacks']);
		expect(
			rank(listing, ' ')
				.map(({ entry }) => entry.repo)
				.slice(0, 3),
		).toEqual(['FabricMC/fabric-api', 'TerraformersMC/ModMenu', 'b/fabric']);
	});

	// ender-index's web page bundles the ranking for a browser, where the client's disk and network are not
	test('the ranking and the spelling of a spec reach nothing but the range parser, so a browser can run them', async () => {
		const imports = async file =>
			[...(await Bun.file(file).text()).matchAll(/^import .* from '(.+)';$/gm)].map(m => m[1]);

		expect(await imports('src/mods/rank.js')).toEqual(['./range']);
		expect(await imports('src/mods/range.js')).toEqual([]);
		expect(await imports('src/mods/spec.js')).toEqual([]);
		expect(await imports('src/mods/support.js')).toEqual([]);
	});

	test('a missing index says where it looked', async () => {
		await expect(search('x', { index: join(index, 'nowhere') })).rejects.toThrow(
			`No mod index at ${join(index, 'nowhere')}`,
		);
	});
});

describe('a bare name', () => {
	test('becomes the repository whose jars declare that mod id', async () => {
		const logged = spyOn(console, 'log').mockImplementation(() => {});

		try {
			expect(await refineModSpec(parseModSpec('modmenu'), { index })).toEqual({
				source: 'github',
				id: 'TerraformersMC/ModMenu',
			});
			expect(await refineModSpec(parseModSpec('fabric-api@0.165.0+26.3'), { index })).toEqual({
				source: 'github',
				id: 'FabricMC/fabric-api',
				version: '0.165.0+26.3',
			});
			expect(logged.mock.calls.map(([line]) => line)).toContain('  modmenu is gh:TerraformersMC/ModMenu');
		} finally {
			logged.mockRestore();
		}
	});

	test('the index does not know is refused, naming the prefixes that reach elsewhere', async () => {
		await expect(refineModSpec(parseModSpec('jei'), { index })).rejects.toThrow(
			'"jei" is not a mod the index knows. For Modrinth write mr:jei, for CurseForge cf:jei.',
		);
	});

	test('claimed only by repositories nobody has vouched for is refused, and says how to choose one', async () => {
		await expect(refineModSpec(parseModSpec('sodium'), { index })).rejects.toThrow(
			'"sodium" is claimed in the index only by repositories too new or unknown to take on a name alone',
		);
	});
});

describe('a published index', () => {
	let server;
	let home;
	let previousHome;
	let answer;
	const served = [];

	beforeAll(async () => {
		home = await mkdtemp(join(tmpdir(), 'ender-home-'));
		previousHome = process.env.ENDER_HOME;
		process.env.ENDER_HOME = home;
		server = Bun.serve({
			port: 0,
			fetch: request => {
				// An index from before it named its data shape; these tests count what the listing costs
				if (new URL(request.url).pathname.endsWith('/index.json')) return new Response('no', { status: 404 });

				const status = answer(request);

				served.push(status);

				if (status === 304) return new Response(undefined, { status: 304 });
				if (status !== 200) return new Response('no', { status });

				return Response.json(listing, { headers: { etag: '"v1"' } });
			},
		});
	});

	afterAll(async () => {
		server.stop();

		if (previousHome === undefined) delete process.env.ENDER_HOME;
		else process.env.ENDER_HOME = previousHome;

		await rm(home, { recursive: true, force: true });
	});

	const base = name => `http://localhost:${server.port}/${name}`;

	test('is fetched whole once, and after that only asked whether it changed', async () => {
		answer = request => (request.headers.get('if-none-match') === '"v1"' ? 304 : 200);

		const first = await search('menu', { index: base('a') });

		served.length = 0;
		forgetLoaded();

		const again = await search('menu', { index: base('a') });

		expect(served).toEqual([304]);
		expect(again).toEqual(first);
	});

	test('a copy kept whole, as before its tag was kept apart, is still only asked whether it changed', async () => {
		const url = `${base('c')}/search.json`;
		const name = new Bun.CryptoHasher('sha1').update(url).digest('hex');

		await Bun.write(
			join(home, 'cache', 'index', `${name}.json`),
			JSON.stringify({ etag: '"v1"', fetched: 'then', body: listing }),
		);
		answer = request => (request.headers.get('if-none-match') === '"v1"' ? 304 : 200);
		served.length = 0;
		forgetLoaded();

		const hits = await search('menu', { index: base('c') });

		expect(served).toEqual([304]);
		expect(hits.map(hit => hit.id)).toEqual(['TerraformersMC/ModMenu']);
	});

	test('places dependencies by a listing kept within a day, asking nothing, while a search asks for the newest', async () => {
		const index = base('kept-day');
		const url = `${index}/search.json`;
		const tag = join(home, 'cache', 'index', `${new Bun.CryptoHasher('sha1').update(url).digest('hex')}.tag.json`);

		answer = request => (request.headers.get('if-none-match') === '"v1"' ? 304 : 200);
		served.length = 0;
		forgetLoaded();
		await loadListing({ index });

		expect(served).toEqual([200]);

		served.length = 0;
		forgetLoaded();
		await loadListing({ index });

		expect(served).toEqual([]);

		await loadListing({ index }, { fresh: true });

		expect(served).toEqual([304]);

		// A day on, the kept copy is asked about again even for placing dependencies
		await Bun.write(tag, JSON.stringify({ etag: '"v1"', fetched: new Date(Date.now() - 25 * 3600_000).toISOString() }));
		served.length = 0;
		forgetLoaded();
		await loadListing({ index });

		expect(served).toEqual([304]);
	});

	test('unreachable, the kept copy is used and that is said', async () => {
		answer = () => 200;

		await search('menu', { index: base('b') });

		answer = () => 503;
		forgetLoaded();

		const warned = spyOn(console, 'warn').mockImplementation(() => {});

		try {
			const hits = await search('menu', { index: base('b') });

			expect(hits.map(hit => hit.id)).toEqual(['TerraformersMC/ModMenu']);
			expect(warned.mock.calls[0][0]).toContain('The index could not be reached');
		} finally {
			warned.mockRestore();
		}
	});
});

describe('mods on Codeberg and GitLab', () => {
	const context = () => ({ minecraft: '26.3', loader: 'fabric', index });

	test('resolve from their records, kept apart from GitHub owners', async () => {
		await Bun.write(
			join(index, 'mods', 'codeberg.org', 'enjarai', 'barrel.json'),
			JSON.stringify({ releases: [release('3.8.4', [asset('barrel.jar', [mod('do_a_barrel_roll')])])] }),
		);

		const resolved = await hosted('codeberg').resolve({ source: 'codeberg', id: 'enjarai/barrel' }, context());

		expect(resolved.source).toBe('codeberg');
		expect(resolved.version).toBe('3.8.4');
	});

	test('one the index has not crawled says how to get it crawled', async () => {
		await expect(hosted('gitlab').resolve({ source: 'gitlab', id: 'g/missing' }, context())).rejects.toThrow(
			'gitlab:g/missing is not in the index; "ender submit gl:g/missing" has it listed within minutes',
		);
	});

	test('a dependency claimed only by an unvouched repository is kept as unplaced, with its claimant, not installed', async () => {
		const record = { releases: [release('1.0', [asset('m.jar', [mod('m', { depends: ['sodium'] })])])] };
		const resolved = await resolveFromRecord(record, { source: 'github', id: 'IrisShaders/Iris' }, context());

		expect(resolved.dependencies).toEqual([]);
		expect(resolved.unplaced.map(({ modId, claimants }) => [modId, claimants.map(claimant => claimant.repo)])).toEqual([
			['sodium', [expect.any(String)]],
		]);
	});

	test('resolve together, kept in the order declared with what they depend on after them', async () => {
		const declared = Array.from({ length: RESOLVE_CONCURRENCY * 2 }, (_, at) => `o/m${at}`);

		for (const [at, id] of declared.entries()) {
			const depends = at === 0 ? ['core-lib'] : [];

			await Bun.write(
				join(index, 'mods', 'codeberg.org', `${id}.json`),
				JSON.stringify({ releases: [release('1.0', [asset(`m${at}.jar`, [mod(`m${at}`, { depends })])])] }),
			);
		}

		await Bun.write(
			join(index, 'mods', 'gitlab.com', 'lib', 'core.json'),
			JSON.stringify({ releases: [release('1.0', [asset('core.jar', [mod('core-lib')])])] }),
		);

		const resolved = await resolveAll(
			declared.map(id => ({ source: 'codeberg', id })),
			context(),
		);

		expect(resolved.map(({ key, requested }) => [key, requested])).toEqual([
			...declared.map(id => [`codeberg:${id}`, true]),
			['gitlab:lib/core', false],
		]);
	});

	test('a declared mod that cannot resolve fails the lot, where a dependency that cannot is said', async () => {
		const elsewhere = join(index, 'without-core');
		const inElsewhere = { ...context(), index: elsewhere };

		await Bun.write(join(elsewhere, 'search.json'), JSON.stringify(listing));
		await Bun.write(
			join(elsewhere, 'mods', 'codeberg.org', 'o', 'd.json'),
			JSON.stringify({ releases: [release('1.0', [asset('d.jar', [mod('d', { depends: ['core-lib'] })])])] }),
		);

		await expect(
			resolveAll(
				[
					{ source: 'codeberg', id: 'o/d' },
					{ source: 'gitlab', id: 'g/missing' },
				],
				inElsewhere,
			),
		).rejects.toThrow('gitlab:g/missing is not in the index');

		const warned = spyOn(console, 'warn').mockImplementation(() => {});

		try {
			const resolved = await resolveAll([{ source: 'codeberg', id: 'o/d' }], inElsewhere);

			expect(resolved.map(({ key }) => key)).toEqual(['codeberg:o/d']);
			expect(warned.mock.calls.map(([line]) => line)).toContain(
				'!! gitlab:lib/core is not in the index; "ender submit gl:lib/core" has it listed within minutes',
			);
		} finally {
			warned.mockRestore();
		}
	});

	test('a dependency on a mod hosted elsewhere is declared from that host', async () => {
		const record = { releases: [release('1.0', [asset('m.jar', [mod('m', { depends: ['core-lib'] })])])] };
		const resolved = await resolveFromRecord(record, { source: 'github', id: 'a/m' }, context());

		expect(resolved.dependencies).toEqual([{ source: 'gitlab', id: 'lib/core' }]);
	});
});

describe("the support an instance's authors take", () => {
	test('is grouped by author, each link once, with mods from elsewhere and without a link counted apart', () => {
		const entries = [
			entry('maker/one', [mod('one')], { funding: [{ platform: 'ko_fi', url: 'https://ko-fi.com/maker' }] }),
			entry('maker/two', [mod('two')], {
				funding: [
					{ platform: 'ko_fi', url: 'https://ko-fi.com/maker' },
					{ platform: 'custom', url: 'https://www.maker.example/tip' },
				],
			}),
			entry('quiet/three', [mod('three')]),
		];
		const found = authorsOf(
			[
				{ source: 'github', id: 'maker/one' },
				{ source: 'github', id: 'maker/two' },
				{ source: 'github', id: 'maker/two' },
				{ source: 'github', id: 'quiet/three' },
				{ source: 'modrinth', id: 'sodium' },
				{ source: 'local', path: './x.jar' },
			],
			entries,
		);

		expect(found).toEqual({
			authors: [
				{
					owner: 'maker',
					host: 'github',
					links: [
						{ url: 'https://ko-fi.com/maker', label: 'Ko-fi' },
						{ url: 'https://www.maker.example/tip', label: 'maker.example' },
					],
					mods: ['maker/one', 'maker/two'],
				},
			],
			unsupported: ['quiet/three'],
			elsewhere: ['modrinth:sodium'],
		});
	});
});

describe('a mod whose requirement nothing installs', () => {
	const idsCache = join(tmpdir(), `ender-ids-${process.pid}.json`);
	const resolution = {
		source: 'github',
		id: 'IrisShaders/Iris',
		unplaced: [{ modId: 'sodium', claimants: [{ host: 'github', repo: 'someone/sodium-fork', stars: 3 }] }],
	};

	test('is refused with a line for each claimant, and nothing declared', async () => {
		await expect(refuseUnplaced([resolution], [], {}, 'ender add iris', idsCache)).rejects.toThrow(
			[
				'github:IrisShaders/Iris requires "sodium", and no repository claiming it is established enough to install unasked. Name the one you trust beside it, or its own source:',
				'  ender add iris gh:someone/sodium-fork   3 stars',
				'Nothing was added; --no-deps adds it without what it requires.',
			].join('\n'),
		);
	});

	test('goes in once the requirement is named beside it, by its id or by a claimant', async () => {
		await refuseUnplaced([resolution], [{ source: 'modrinth', id: 'sodium' }], {}, 'ender add iris', idsCache);
		await refuseUnplaced([resolution], [{ source: 'github', id: 'someone/sodium-fork' }], {}, 'ender add iris', idsCache);
	});

	test('goes in alone with --no-deps', async () => {
		await refuseUnplaced([resolution], [], { deps: false }, 'ender add iris', idsCache);
	});

	test('goes in beside a jar that declares the requirement, whatever its entry is called', async () => {
		const scratch = await mkdtemp(join(tmpdir(), 'ender-ids-'));
		const sodium = await jarIn(scratch, { 'fabric.mod.json': JSON.stringify({ id: 'sodium', version: '1' }) });
		const beside = { source: 'modrinth', id: 'embeddium-fabric', file: { filename: 'e.jar', localPath: sodium } };
		const cache = join(scratch, 'ids.json');

		try {
			await refuseUnplaced([resolution, beside], [{ source: 'modrinth', id: 'embeddium-fabric' }], {}, 'ender add iris', cache);
			await expect(refuseUnplaced([resolution], [], {}, 'ender add iris', cache)).rejects.toThrow('requires "sodium"');
		} finally {
			await rm(scratch, { recursive: true, force: true });
		}
	});
});

describe("the index's data shape", () => {
	const indexAt = async manifest => {
		const directory = await mkdtemp(join(tmpdir(), 'ender-shape-'));

		await Bun.write(join(directory, 'search.json'), '[]');
		if (manifest !== undefined) await Bun.write(join(directory, 'index.json'), JSON.stringify(manifest));

		return directory;
	};

	test('is said once when the index publishes a newer one than this ender reads, and read anyway', async () => {
		const index = await indexAt({ schema: KNOWN_SCHEMA + 1, files: {} });
		const warned = spyOn(console, 'warn').mockImplementation(() => {});

		try {
			forgetLoaded();
			expect(await loadListing({ index })).toEqual([]);
			expect(await loadListing({ index })).toEqual([]);
			expect(warned).toHaveBeenCalledTimes(1);
			expect(String(warned.mock.calls[0][0])).toContain(`publishes data shape ${KNOWN_SCHEMA + 1}`);
		} finally {
			warned.mockRestore();
			await rm(index, { recursive: true, force: true });
		}
	});

	test('says nothing for the shape it knows, or an index that names none', async () => {
		const known = await indexAt({ schema: KNOWN_SCHEMA, files: {} });
		const unnamed = await indexAt(undefined);
		const warned = spyOn(console, 'warn').mockImplementation(() => {});

		try {
			forgetLoaded();
			expect(await checkShape({ index: known })).toBe(KNOWN_SCHEMA);
			expect(await checkShape({ index: unnamed })).toBeUndefined();
			expect(warned).not.toHaveBeenCalled();
		} finally {
			warned.mockRestore();
			await rm(known, { recursive: true, force: true });
			await rm(unnamed, { recursive: true, force: true });
		}
	});
});

test('weighs a repository that declares a mod with no id as providing nothing by it, rather than failing', () => {
	const entries = [
		entry('a/lib', [mod('lib-core', { provides: ['lib-api'] }), mod(undefined, { provides: ['lib-api'] })]),
		entry('b/other', [{ loader: 'fabric', name: 'Nameless', provides: ['lib-api'] }], { stars: 900 }),
	];

	expect(claimantsOf('lib-api', entries).map(found => found.repo)).toEqual(['a/lib']);
});

test('places a mod id by providers.json as providerOf would: the first claimant that fits, trusted for its stars, its owner or its author', () => {
	const fabric = [{ loader: 'fabric', minecraft: '~26.3' }];
	const forge = [{ loader: 'forge', minecraft: '1.20.1' }];
	const providers = {
		repositories: [
			{ host: 'github', repo: 'new/copy', targets: fabric },
			{ host: 'github', repo: 'big/lib', established: true, targets: forge },
			{ host: 'github', repo: 'known/lib', author: true, targets: fabric },
			{ host: 'github', repo: 'me/lib', targets: fabric },
		],
		ids: { lib: [0, 1, 2], mine: [0, 3] },
	};
	const onFabric = { minecraft: '26.3', loader: 'fabric' };

	expect(fromProviders('lib', providers, undefined, onFabric).provider.repo).toBe('known/lib');
	expect(fromProviders('lib', providers, undefined, onFabric).claimants.map(found => found.repo)).toEqual([
		'new/copy',
		'known/lib',
	]);
	expect(fromProviders('lib', providers, undefined, { minecraft: '1.20.1', loader: 'forge' }).provider.repo).toBe(
		'big/lib',
	);
	expect(fromProviders('mine', providers, undefined, onFabric).provider).toBeUndefined();
	expect(fromProviders('mine', providers, { host: 'github', repo: 'me/app' }, onFabric).provider.repo).toBe('me/lib');
	expect(fromProviders('unknown', providers, undefined, onFabric)).toEqual({ provider: undefined, claimants: [] });
});

describe('an index whose data moved', () => {
	const published = 'https://index.example/data';
	const cdn = 'https://cdn.example/ender';
	let home;
	let previousHome;
	let realFetch;
	let manifest;
	let asked;

	beforeAll(async () => {
		home = await mkdtemp(join(tmpdir(), 'ender-moved-'));
		previousHome = process.env.ENDER_HOME;
		process.env.ENDER_HOME = home;
		realFetch = globalThis.fetch;
		// The manifest answers as each test sets it; every other file names where it was served from
		globalThis.fetch = async url => {
			asked.push(url);

			if (url === `${published}/index.json`) return manifest();

			return Response.json([{ sha256: 'AB', reason: `from ${new URL(url).host}` }], { headers: { etag: '"k"' } });
		};
	});

	afterAll(async () => {
		globalThis.fetch = realFetch;

		if (previousHome === undefined) delete process.env.ENDER_HOME;
		else process.env.ENDER_HOME = previousHome;

		await rm(home, { recursive: true, force: true });
	});

	const run = async context => {
		forgetLoaded();
		asked = [];

		return { base: await indexBase(context), bad: (await knownBad(context)).get('ab') };
	};
	const manifestNaming = data => () =>
		Response.json({ schema: 1, ...(data ? { data } : {}) }, { headers: { etag: `"${data}"` } });
	const remembered = async () => Bun.file(join(home, 'cache', 'index', 'moved.json')).json();

	test('is read where the published manifest says it is now, which is remembered for when that manifest is gone', async () => {
		manifest = manifestNaming(`${cdn}/`);

		expect(await run({ published })).toEqual({ base: cdn, bad: 'from cdn.example' });
		expect(asked).toEqual([`${published}/index.json`, `${cdn}/known-bad.json`]);
		expect(await remembered()).toEqual({ [published]: cdn });

		manifest = () => new Response('gone', { status: 404 });

		expect(await run({ published })).toEqual({ base: cdn, bad: 'from cdn.example' });
	});

	test('moves back when the manifest stops naming another address', async () => {
		manifest = manifestNaming(`${cdn}/`);
		await run({ published });
		expect(await remembered()).toEqual({ [published]: cdn });

		manifest = manifestNaming(undefined);

		expect(await run({ published })).toEqual({ base: published, bad: 'from index.example' });
		expect(await remembered()).toEqual({});
	});

	test('follows only https, and never from an address the player set', async () => {
		for (const data of ['http://cdn.example/ender', 'file:///etc', '../elsewhere', 7]) {
			manifest = manifestNaming(data);

			expect((await run({ published })).base).toBe(published);
		}

		manifest = manifestNaming(cdn);

		expect(await run({ index: 'https://mine.example/data' })).toEqual({
			base: 'https://mine.example/data',
			bad: 'from mine.example',
		});
		expect(asked).toEqual(['https://mine.example/data/known-bad.json']);
	});

	test('unreachable, is read where the kept copy of its manifest says', async () => {
		manifest = manifestNaming(cdn);
		await run({ published });
		await rm(join(home, 'cache', 'index', 'moved.json'));

		manifest = () => {
			throw new TypeError('network down');
		};
		const warned = spyOn(console, 'warn').mockImplementation(() => {});

		try {
			expect((await run({ published })).base).toBe(cdn);
		} finally {
			warned.mockRestore();
		}
	});
});

describe('an update', () => {
	test('reads ahead what placing dependencies needs, and never the listing, five times its size', async () => {
		const home = await mkdtemp(join(tmpdir(), 'ender-ahead-'));
		const previousHome = process.env.ENDER_HOME;
		const asked = [];
		const server = Bun.serve({
			port: 0,
			fetch: request => {
				asked.push(new URL(request.url).pathname);

				return Response.json(request.url.endsWith('index.json') ? { schema: 1 } : [], { headers: { etag: '"e"' } });
			},
		});

		process.env.ENDER_HOME = home;
		forgetLoaded();

		try {
			const index = `http://localhost:${server.port}/data`;

			readAhead({ mods: [{ source: 'modrinth', id: 'sodium' }] }, { index });
			readAhead({ mods: [{ source: 'github', id: 'a/b' }] }, { index });
			await Promise.all([loadProviders({ index }), checkShape({ index })]);

			expect(asked.sort()).toEqual(['/data/index.json', '/data/providers.json']);
		} finally {
			server.stop();

			if (previousHome === undefined) delete process.env.ENDER_HOME;
			else process.env.ENDER_HOME = previousHome;

			await rm(home, { recursive: true, force: true });
		}
	});
});

describe('placing dependencies by a kept providers.json', () => {
	test('takes a copy up to a week old as it is, and one a day old at most when it cannot place an id', async () => {
		const home = await mkdtemp(join(tmpdir(), 'ender-kept-providers-'));
		const previousHome = process.env.ENDER_HOME;
		const realFetch = globalThis.fetch;
		const index = 'https://index.example/data';
		const lib = repo => ({ host: 'github', repo, stars: 500, targets: [{ loader: 'fabric', minecraft: '~26.3' }] });
		const before = { repositories: [lib('a/old-lib')], ids: { 'old-lib': [0] } };
		const after = { repositories: [lib('a/old-lib'), lib('b/new-lib')], ids: { 'old-lib': [0], 'new-lib': [1] } };
		let published = before;
		let asked = 0;

		process.env.ENDER_HOME = home;
		globalThis.fetch = async url => {
			if (url.endsWith('/index.json')) return new Response('none', { status: 404 });

			asked += 1;

			return Response.json(published, { headers: { etag: `"${published.repositories.length}"` } });
		};

		const requiring = (...ids) => ({
			releases: [release('1.0', [asset('app-1.0.jar', [mod('app', { depends: [...ids, 'minecraft'] })])])],
		});
		const placed = async (record, extra = {}) =>
			(
				await resolveFromRecord(
					record,
					{ source: 'github', id: 'me/app' },
					{ minecraft: '26.3', loader: 'fabric', index, ...extra },
				)
			).dependencies;

		const ageKept = async hours => {
			for (const file of new Bun.Glob('*.tag.json').scanSync(join(home, 'cache', 'index'))) {
				const tag = await Bun.file(join(home, 'cache', 'index', file)).json();

				await Bun.write(
					join(home, 'cache', 'index', file),
					JSON.stringify({ ...tag, fetched: new Date(Date.now() - hours * 3_600_000).toISOString() }),
				);
			}
		};

		try {
			forgetLoaded();
			await loadProviders({ index });
			published = after;
			forgetLoaded();
			asked = 0;

			// Fetched within the day: what it places, it places; what it cannot, waits, asking nothing, and is remembered
			expect(await placed(requiring('old-lib'))).toEqual([{ source: 'github', id: 'a/old-lib' }]);
			expect(await placed(requiring('old-lib', 'new-lib'))).toEqual([{ source: 'github', id: 'a/old-lib' }]);
			expect(asked).toBe(0);

			// Two days on, an update asks nothing about what a table that fresh could not place
			await ageKept(48);
			forgetLoaded();

			expect(await placed(requiring('new-lib'))).toEqual([]);
			expect(asked).toBe(0);

			// A player adding mods asks the newest for what the copy cannot place, as a library may be as new as the mod
			forgetLoaded();

			expect(await placed(requiring('new-lib'), { adding: true })).toEqual([{ source: 'github', id: 'b/new-lib' }]);
			expect(asked).toBe(1);

			// Something nothing provides is asked about once, then remembered for the week the table is kept
			await ageKept(48);
			forgetLoaded();

			expect(await placed(requiring('nobody-has-this'))).toEqual([]);
			expect(asked).toBe(2);

			await ageKept(48);
			forgetLoaded();

			expect(await placed(requiring('nobody-has-this'))).toEqual([]);
			expect(asked).toBe(2);
		} finally {
			globalThis.fetch = realFetch;
			forgetLoaded();

			if (previousHome === undefined) delete process.env.ENDER_HOME;
			else process.env.ENDER_HOME = previousHome;

			await rm(home, { recursive: true, force: true });
		}
	});
});

describe("records by the index's change file", () => {
	test('are asked for only when listed as changed since they were known current, or kept from before it reaches', async () => {
		const home = await mkdtemp(join(tmpdir(), 'ender-changes-'));
		const previousHome = process.env.ENDER_HOME;
		const hour = 3_600_000;
		const at = hours => new Date(Date.parse('2026-11-23T00:00:00.000Z') + hours * hour).toISOString();
		const records = { 'a/one': { releases: [], v: 1 }, 'a/two': { releases: [], v: 1 } };
		let changes;
		const asked = [];
		const server = Bun.serve({
			port: 0,
			fetch: request => {
				const path = new URL(request.url).pathname.replace(/^\/data\//, '');

				if (path === 'index.json') return new Response('none', { status: 404 });
				if (path === 'changes.json') return changes ? Response.json(changes) : new Response('none', { status: 404 });

				asked.push(path);

				const name = path.replace(/^mods\//, '').replace(/\.json$/, '');
				const found = records[name];

				if (!found) return new Response('none', { status: 404 });

				const etag = `"${found.v}"`;

				return request.headers.get('if-none-match') === etag
					? new Response(undefined, { status: 304 })
					: Response.json(found, { headers: { etag } });
			},
		});
		const index = `http://localhost:${server.port}/data`;
		const run = async (...names) => {
			forgetLoaded();
			asked.length = 0;

			const read = await Promise.all(names.map(name => loadRecord(name, { index })));

			return { asked: asked.sort(), read: read.map(found => found?.v) };
		};

		process.env.ENDER_HOME = home;

		try {
			changes = { since: at(-168), generated: at(0), records: {} };

			expect(await run('a/one', 'a/two')).toEqual({ asked: ['mods/a/one.json', 'mods/a/two.json'], read: [1, 1] });
			expect(await run('a/one', 'a/two')).toEqual({ asked: [], read: [1, 1] });

			// a/two changes; read just after, it is asked for once more in case the copy read was the one before
			records['a/two'] = { releases: [], v: 2 };
			changes = { since: at(-167), generated: at(1), records: { 'mods/a/two.json': at(1) } };

			expect(await run('a/one', 'a/two')).toEqual({ asked: ['mods/a/two.json'], read: [1, 2] });
			expect(await run('a/one', 'a/two')).toEqual({ asked: ['mods/a/two.json'], read: [1, 2] });

			changes = { since: at(-166), generated: at(2), records: { 'mods/a/two.json': at(1) } };

			expect(await run('a/one', 'a/two')).toEqual({ asked: ['mods/a/two.json'], read: [1, 2] });
			expect(await run('a/one', 'a/two')).toEqual({ asked: [], read: [1, 2] });

			// A player away longer than the file reaches asks for what it kept from before
			changes = { since: at(3), generated: at(171), records: {} };

			expect((await run('a/one', 'a/two')).asked).toEqual(['mods/a/one.json', 'mods/a/two.json']);

			// A record the index removed answers 404, and its copy is not kept
			delete records['a/one'];
			changes = { since: at(4), generated: at(172), records: { 'mods/a/one.json': at(172) } };

			expect(await run('a/one', 'a/two')).toEqual({ asked: ['mods/a/one.json'], read: [undefined, 2] });

			// An index with no change file is asked about each record, as before
			changes = undefined;

			expect((await run('a/two')).asked).toEqual(['mods/a/two.json']);
			expect((await run('a/two')).asked).toEqual(['mods/a/two.json']);
		} finally {
			server.stop();
			forgetLoaded();

			if (previousHome === undefined) delete process.env.ENDER_HOME;
			else process.env.ENDER_HOME = previousHome;

			await rm(home, { recursive: true, force: true });
		}
	});
});

describe("a record's releases file", () => {
	test('is read in place of the record where the index publishes one, and the record where it has none yet', async () => {
		const home = await mkdtemp(join(tmpdir(), 'ender-releases-'));
		const previousHome = process.env.ENDER_HOME;
		const asked = [];
		let manifest = { schema: 1, files: { releases: { path: 'releases/{owner}/{repo}.json' } } };
		const server = Bun.serve({
			port: 0,
			fetch: request => {
				const path = new URL(request.url).pathname.replace(/^\/data\//, '');

				asked.push(path);

				if (path === 'index.json') return Response.json(manifest);
				if (path === 'releases/a/slim.json') return Response.json({ releases: [], from: 'releases' });
				if (path.startsWith('mods/')) return Response.json({ releases: [], from: 'record', stars: 3 });

				return new Response('none', { status: 404 });
			},
		});
		const index = `http://localhost:${server.port}/data`;
		const read = async name => {
			forgetLoaded();
			asked.length = 0;

			return { from: (await loadRecord(name, { index }))?.from, asked: asked.filter(path => path !== 'index.json') };
		};

		process.env.ENDER_HOME = home;

		try {
			expect(await read('a/slim')).toEqual({ from: 'releases', asked: ['changes.json', 'releases/a/slim.json'] });
			expect(await read('a/new')).toEqual({
				from: 'record',
				asked: ['changes.json', 'releases/a/new.json', 'mods/a/new.json'],
			});

			// An index from before it published them names none, and is asked for the record alone
			manifest = { schema: 1, files: {} };

			expect(await read('a/slim')).toEqual({ from: 'record', asked: ['changes.json', 'mods/a/slim.json'] });
		} finally {
			server.stop();
			forgetLoaded();

			if (previousHome === undefined) delete process.env.ENDER_HOME;
			else process.env.ENDER_HOME = previousHome;

			await rm(home, { recursive: true, force: true });
		}
	});
});
