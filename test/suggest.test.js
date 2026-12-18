import { mkdir, mkdtemp, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';

import { offerSuggesting, suggest } from '../src/commands/suggest';
import { issueBody, suggestionAnswer, suggestionOf } from '../src/indexIssues';
import * as instances from '../src/instance';
import { SHORT, markReached, picked, ranked, suggestable } from '../src/suggest';
import { jar } from './jars';

const HOUR = 3_600_000;

const entry = (key, extra = {}) => ({
	key,
	version: '1.0',
	filename: `${key.split('/').at(-1)}.jar`,
	requested: true,
	...extra,
});

/** Each entry's mods as readMods reads them, by filename. */
const modsBy = table => found => table[found.filename];

describe('the mods a player can suggest', () => {
	const sodium = entry('github:caffeine/sodium');
	const iris = entry('github:iris/iris');
	const map = entry('codeberg:me/minimap');
	const cloth = entry('github:shedaniel/cloth-config');
	const pulled = entry('github:fabric/fabric-api', { requested: false });
	const elsewhere = entry('modrinth:lithium');
	const table = {
		'sodium.jar': [{ id: 'sodium' }],
		'iris.jar': [{ id: 'iris', suggests: ['sodium'] }],
		'minimap.jar': [{ id: 'minimap', depends: ['cloth-config2'] }],
		'cloth-config.jar': [{ id: 'cloth', provides: ['cloth-config2'] }],
		'fabric-api.jar': [{ id: 'fabric-api' }],
		'lithium.jar': [{ id: 'lithium' }],
	};

	test('leave out libraries, what the player did not ask for, mods the index does not list, and a pair a mod declares', () => {
		const lock = { mods: [sodium, iris, map, cloth, pulled, elsewhere] };

		expect(suggestable(lock, modsBy(table))).toEqual([sodium, iris, map]);
	});

	test('leave out a mod whose every pairing is declared, either way round', () => {
		expect(suggestable({ mods: [sodium, iris] }, modsBy(table))).toEqual([]);
		expect(
			suggestable(
				{ mods: [sodium, iris] },
				modsBy({ ...table, 'iris.jar': [{ id: 'iris' }], 'sodium.jar': [{ id: 'sodium', suggests: ['iris'] }] }),
			),
		).toEqual([]);
	});

	test('keep two mods of one owner, who has not declared them together', () => {
		const shaders = entry('github:iris/shaders');

		expect(suggestable({ mods: [iris, shaders] }, modsBy({ ...table, 'shaders.jar': [{ id: 'shaders' }] }))).toEqual([
			iris,
			shaders,
		]);
	});

	test('come first when the index can least tell they go with anything: fewest of their owner, relations and stars', () => {
		const list = ['github:big/sodium', 'github:me/a', 'github:me/b', 'github:lone/gem', 'github:lib/glue'].map(key =>
			entry(key),
		);
		const listing = [
			{ repo: 'big/sodium', stars: 5000, usedBy: 100 },
			{ repo: 'me/a', stars: 10 },
			{ repo: 'me/b', stars: 12 },
			{ repo: 'lone/gem', stars: 11 },
			{ repo: 'lib/glue', stars: 11, suggests: ['github:Big/Sodium'] },
			{ repo: 'other/x', suggests: ['github:lib/glue'] },
		];

		expect(ranked(list, listing).map(found => found.key)).toEqual([
			'github:lone/gem',
			'github:me/a',
			'github:lib/glue',
			'github:me/b',
			'github:big/sodium',
		]);
		expect(
			ranked(
				['github:x/used', 'github:y/suggested', 'github:z/plain'].map(key => entry(key)),
				[
					{ repo: 'x/used', stars: 5, usedBy: 5 },
					{ repo: 'y/suggested', stars: 5 },
					{ repo: 'z/plain', stars: 5 },
					{ repo: 'q/other', suggests: ['github:y/suggested'] },
				],
			).map(found => found.key),
		).toEqual(['github:z/plain', 'github:y/suggested', 'github:x/used']);
		expect(
			ranked(
				['github:x/everywhere', 'github:y/rare'].map(key => entry(key)),
				[
					{ repo: 'x/everywhere', stars: 5, packs: 900 },
					{ repo: 'y/rare', stars: 5, packs: 2 },
				],
			).map(found => found.key),
		).toEqual(['github:y/rare', 'github:x/everywhere']);
		expect(ranked(list).map(found => found.key)).toEqual([
			'github:big/sodium',
			'github:lone/gem',
			'github:lib/glue',
			'github:me/a',
			'github:me/b',
		]);
	});

	test('are picked by number, key, repository or name, and say which names matched none', () => {
		const list = [sodium, iris, map];

		expect(picked(list, ['1', 'iris/iris', 'MINIMAP', 'github:caffeine/sodium', 'nope', '9'])).toEqual({
			entries: [sodium, iris, map],
			unknown: ['nope', '9'],
		});
	});

	test("reach nothing but the marks of play, so ender web's page can run them in a browser", async () => {
		const source = await Bun.file('src/suggest.js').text();

		expect(source.match(/^import .*$/gm)).toEqual(["import { THANK_AT, hoursOf } from './played';"]);
	});

	test('carry the highest mark of play reached, and none before the first', () => {
		expect(markReached(10 * HOUR - 1)).toBeUndefined();
		expect(markReached(10 * HOUR)).toBe(10);
		expect(markReached(75 * HOUR)).toBe(50);
	});

	test('tell the index only their keys and the mark, and read back as written', () => {
		const answer = suggestionAnswer({ mods: [sodium, map], hours: 50 });

		expect(answer).toEqual({ Mods: 'github:caffeine/sodium\ncodeberg:me/minimap', Hours: '50' });
		expect(suggestionOf(issueBody('suggest', answer))).toEqual({
			mods: ['github:caffeine/sodium', 'codeberg:me/minimap'],
			hours: 50,
		});
	});

	test('read no suggestion of one mod, with hours that are neither a mark nor none, or with anything else written in', () => {
		const body = (mods, hours) => issueBody('suggest', { Mods: mods, Hours: hours });

		expect(suggestionOf(body('github:a/b', '10'))).toBeUndefined();
		expect(suggestionOf(body('github:a/b\ngithub:c/d', '12'))).toBeUndefined();
		expect(suggestionOf(body('github:a/b\ngithub:c/d\nmy whole modlist', '10'))).toBeUndefined();
		expect(suggestionOf(body('github:a/b\ngithub:c/d', '0'))).toEqual({ mods: ['github:a/b', 'github:c/d'], hours: 0 });
		expect(suggestionOf(body('github:a/b\ngithub:c/d', '100'))).toEqual({
			mods: ['github:a/b', 'github:c/d'],
			hours: 100,
		});
	});
});

describe('ender suggest', () => {
	let home, previous, printed, failed;

	beforeEach(async () => {
		home = await mkdtemp(join(tmpdir(), 'ender-suggest-'));
		previous = process.env.ENDER_HOME;
		process.env.ENDER_HOME = home;
		printed = spyOn(console, 'log').mockImplementation(() => {});
		failed = spyOn(console, 'error').mockImplementation(() => {});
	});

	afterEach(async () => {
		printed.mockRestore();
		failed.mockRestore();
		if (previous === undefined) delete process.env.ENDER_HOME;
		else process.env.ENDER_HOME = previous;

		await rm(home, { recursive: true, force: true });
	});

	const lines = spy => spy.mock.calls.map(call => call.join(' ')).join('\n');

	/** An instance holding sodium, iris (declaring sodium) and a minimap, with jars as their builds write them. */
	const survival = async played => {
		const manifest = await instances.create('survival');
		const mods = instances.modsDir(manifest);
		const fabric = json => ({ 'fabric.mod.json': JSON.stringify({ schemaVersion: 1, version: '1.0', ...json }) });

		await mkdir(mods, { recursive: true });

		for (const [name, json] of [
			['sodium', { id: 'sodium' }],
			['iris', { id: 'iris', suggests: { sodium: '*' } }],
			['minimap', { id: 'minimap' }],
		]) {
			await rename(await jar(home, fabric(json)), join(mods, `${name}.jar`));
		}

		await instances.writeLock('survival', {
			mods: [entry('github:caffeine/sodium'), entry('github:iris/iris'), entry('codeberg:me/minimap')],
		});
		await instances.addPlayed('survival', played);

		return manifest;
	};

	const none = async () => [];

	test('lists the mods to suggest, as lines and as JSON', async () => {
		await survival(12 * HOUR);

		expect(await suggest({ positionals: [], flags: { instance: 'survival' } }, { listing: none })).toBe(0);
		expect(lines(printed)).toContain("You've played 10 hours on survival now");
		expect(lines(printed)).toContain(' 3 codeberg:me/minimap');

		printed.mockClear();
		await suggest({ positionals: [], flags: { instance: 'survival', json: true } }, { listing: none });
		expect(JSON.parse(lines(printed))).toEqual({
			instance: 'survival',
			hours: 12,
			mark: 10,
			ask: false,
			short: SHORT,
			mods: ['github:caffeine/sodium', 'github:iris/iris', 'codeberg:me/minimap'],
		});
	});

	test('lists the first few and says how to see the rest, which --all lists', async () => {
		await survival(0);
		const many = Array.from({ length: SHORT + 3 }, (_, at) => entry(`github:owner${at}/mod${at}`));

		await instances.writeLock('survival', { mods: many });
		expect(await suggest({ positionals: [], flags: { instance: 'survival' } }, { listing: none })).toBe(0);
		expect(lines(printed)).toContain(`${SHORT} github:owner${SHORT - 1}/mod${SHORT - 1}`);
		expect(lines(printed)).not.toContain(`github:owner${SHORT}/mod${SHORT}`);
		expect(lines(printed)).toContain('and 3 more, which pair with more already: ender suggest -i survival --all');

		printed.mockClear();
		await suggest({ positionals: [], flags: { instance: 'survival', all: true } }, { listing: none });
		expect(lines(printed)).toContain(`github:owner${SHORT + 2}/mod${SHORT + 2}`);
		expect(lines(printed)).not.toContain('more, which pair');
	});

	test('files the picked mods at any hour, with the mark reached or none, and nothing for a mod not offered', async () => {
		const filed = [];
		const file = async (kind, answer) => {
			filed.push([kind, answer]);

			return { number: 7, url: 'https://github.com/fatlard1993/ender-index/issues/7' };
		};
		const run = names => suggest({ positionals: names, flags: { instance: 'survival' } }, { file, listing: none });

		await survival(3 * HOUR);
		expect(await run(['sodium', 'fabric-api'])).toBe(2);
		expect(await run(['sodium'])).toBe(2);
		expect(await run(['sodium', 'iris'])).toBe(2);
		expect(lines(failed)).toContain('are already affiliated');
		expect(filed).toEqual([]);

		expect(await run(['sodium', 'minimap'])).toBe(0);
		await instances.addPlayed('survival', 50 * HOUR);
		expect(await run(['iris', 'minimap'])).toBe(0);
		expect(filed).toEqual([
			['suggest', { Mods: 'github:caffeine/sodium\ncodeberg:me/minimap', Hours: '0' }],
			['suggest', { Mods: 'github:iris/iris\ncodeberg:me/minimap', Hours: '50' }],
		]);
	});

	test('offers itself at 50 and 100 hours, once each, and at no other mark', async () => {
		const manifest = await survival(10 * HOUR);
		const notified = [];
		const notify = async title => notified.push(title);
		const offer = hours => offerSuggesting(manifest, {}, hours, notify, { listing: none });

		expect(await offer(10)).toBe(false);
		expect(await offer(50)).toBe(true);
		expect(lines(printed)).toContain('ender suggest -i survival');
		expect(await offer(50)).toBe(false);
		expect(await offer(100)).toBe(true);
		expect(await offer(250)).toBe(false);
		expect(notified).toHaveLength(2);
		expect(await instances.readSuggesting('survival')).toEqual({ asked: [50, 100], answered: [] });
	});

	test('offers itself at 50 hours to an instance whose suggesting state is kept in the earlier shape', async () => {
		const manifest = await survival(50 * HOUR);

		await instances.writeSuggesting('survival', { asked: true, suggested: true });
		expect(await offerSuggesting(manifest, {}, 50, undefined, { listing: none })).toBe(true);
		expect(await instances.readSuggesting('survival')).toEqual({ asked: [50], answered: [] });
	});

	test("asks on ender web's card at 50 hours until the player suggests or says not now, and again at 100", async () => {
		await survival(60 * HOUR);
		const asks = async () => {
			printed.mockClear();
			await suggest({ positionals: [], flags: { instance: 'survival', json: true } }, { listing: none });

			return JSON.parse(lines(printed)).ask;
		};
		const file = async () => ({ number: 7, url: 'https://github.com/fatlard1993/ender-index/issues/7' });

		expect(await asks()).toBe(true);
		expect(
			await suggest({ positionals: ['sodium', 'minimap'], flags: { instance: 'survival' } }, { file, listing: none }),
		).toBe(0);
		expect(await asks()).toBe(false);

		await instances.addPlayed('survival', 40 * HOUR);
		expect(await asks()).toBe(true);
		expect(await suggest({ positionals: [], flags: { instance: 'survival', dismiss: true } }, { listing: none })).toBe(
			0,
		);
		expect(lines(printed)).toContain('ender will not ask about survival');
		expect(await asks()).toBe(false);
		expect(await instances.readSuggesting('survival')).toEqual({ asked: [], answered: [50, 100] });
	});

	test('dismisses only an ask ender is making, before reading any mods or the listing', async () => {
		await survival(12 * HOUR);
		const unread = async () => {
			throw new Error('the listing was read');
		};

		expect(
			await suggest({ positionals: [], flags: { instance: 'survival', dismiss: true } }, { listing: unread }),
		).toBe(0);
		expect(lines(printed)).toContain('ender is not asking about survival');
		expect(lines(printed)).toContain('it asks at 50 and 100 hours');
		expect(await instances.readSuggesting('survival')).toEqual({ asked: [], answered: [] });

		printed.mockClear();
		expect(
			await suggest(
				{ positionals: [], flags: { instance: 'survival', dismiss: true, json: true } },
				{ listing: unread },
			),
		).toBe(0);
		expect(JSON.parse(lines(printed))).toEqual({ instance: 'survival', mark: 10, ask: false, dismissed: false });
		expect(await instances.readSuggesting('survival')).toEqual({ asked: [], answered: [] });
	});

	test('offers nothing when fewer than two mods could be suggested', async () => {
		const manifest = await survival(50 * HOUR);

		await instances.writeLock('survival', { mods: [entry('github:a/b')] });
		expect(await offerSuggesting(manifest, {}, 50, undefined, { listing: none })).toBe(false);
		expect(await instances.readSuggesting('survival')).toEqual({ asked: [], answered: [] });
	});
});
