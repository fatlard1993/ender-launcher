import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { thankTheMakers } from '../src/commands/mods';
import * as instances from '../src/instance';
import { hoursOf, markPassed, namesItsMakers } from '../src/played';

const HOUR = 3_600_000;

let home, previous;

beforeEach(async () => {
	home = await mkdtemp(join(tmpdir(), 'ender-played-'));
	previous = process.env.ENDER_HOME;
	process.env.ENDER_HOME = home;
});

afterEach(async () => {
	if (previous === undefined) delete process.env.ENDER_HOME;
	else process.env.ENDER_HOME = previous;

	await rm(home, { recursive: true, force: true });
});

describe('the marks of play', () => {
	test('a session passes a mark only on the session that crosses it', () => {
		expect(markPassed(9.5 * HOUR, 10.2 * HOUR)).toBe(10);
		expect(markPassed(10 * HOUR, 11 * HOUR)).toBeUndefined();
		expect(markPassed(0, 2 * HOUR)).toBeUndefined();
		expect(markPassed(9 * HOUR, 10 * HOUR)).toBe(10);
	});

	test('a session crossing two marks at once is thanked for the higher', () => {
		expect(markPassed(0, 60 * HOUR)).toBe(50);
	});

	test('a card names its makers from the first mark on', () => {
		expect(namesItsMakers(10 * HOUR - 1)).toBe(false);
		expect(namesItsMakers(10 * HOUR)).toBe(true);
		expect(hoursOf(10 * HOUR - 1)).toBe(9);
	});

	test('the marks reach nothing but themselves, so a browser can run them', async () => {
		const source = await Bun.file('src/played.js').text();

		expect(source).not.toMatch(/^import /m);
	});
});

describe("an instance's play", () => {
	test('adds up over sessions, from nothing for an instance never played', async () => {
		await instances.create('survival');

		expect(await instances.readPlayed('survival')).toBe(0);
		expect(await instances.addPlayed('survival', 2 * HOUR)).toEqual({ before: 0, after: 2 * HOUR });
		expect(await instances.addPlayed('survival', HOUR)).toEqual({ before: 2 * HOUR, after: 3 * HOUR });
		expect(await instances.readPlayed('survival')).toBe(3 * HOUR);
	});
});

describe('thanking the makers when a mark is passed', () => {
	const said = async (manifest, config, starredEnder = async () => false) => {
		const lines = [];
		const notes = [];
		const real = console.log;

		console.log = (...parts) => lines.push(parts.join(' '));

		try {
			await thankTheMakers(manifest, config, 10, async (title, body) => notes.push([title, body]), { starredEnder });
		} finally {
			console.log = real;
		}

		return { lines, notes };
	};

	const indexWith = async entries => {
		const index = join(home, 'index');

		await Bun.write(join(index, 'search.json'), JSON.stringify(entries));

		return index;
	};

	const entry = (repo, funding) => ({ repo, stars: 1, description: '', targets: [], funding });

	test('says how many of its authors take support, and where to see them, in the terminal and as a notice', async () => {
		const manifest = await instances.create('survival', {
			mods: [
				{ source: 'github', id: 'maker/one' },
				{ source: 'github', id: 'other/two' },
			],
		});
		const index = await indexWith([
			entry('maker/one', [{ platform: 'ko_fi', url: 'https://ko-fi.com/maker' }]),
			entry('other/two', [{ platform: 'github', url: 'https://github.com/sponsors/other' }]),
		]);

		expect(await said(manifest, { index })).toEqual({
			lines: [
				'10 hours in survival. 2 authors of its mods take support: ender support -i survival',
				'A star on GitHub helps other players find ender: https://github.com/fatlard1993/ender-launcher',
			],
			notes: [['10 hours in survival', '2 authors of its mods take support. Its card in ender web names them.']],
		});
	});

	test('asks for a star whether or not anyone could say who starred it, and not once the account has', async () => {
		const manifest = await instances.create('starry', {
			mods: [{ source: 'github', id: 'maker/one' }],
		});
		const index = await indexWith([entry('maker/one', [{ platform: 'ko_fi', url: 'https://ko-fi.com/maker' }])]);
		const asks = ({ lines }) => lines.filter(line => line.startsWith('A star on GitHub')).length;

		expect(asks(await said(manifest, { index }, async () => true))).toBe(0);
		expect(asks(await said(manifest, { index }, async () => undefined))).toBe(1);
		expect(
			asks(
				await said(manifest, { index }, async () => {
					throw new Error('no account');
				}),
			),
		).toBe(1);
	});

	test("names no authors when none of its mods' authors takes support, and still asks for a star", async () => {
		const manifest = await instances.create('quiet', { mods: [{ source: 'github', id: 'quiet/one' }] });
		const index = await indexWith([entry('quiet/one', [])]);

		expect(await said(manifest, { index })).toEqual({
			lines: ['A star on GitHub helps other players find ender: https://github.com/fatlard1993/ender-launcher'],
			notes: [],
		});
	});
});
