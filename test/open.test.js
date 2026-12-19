import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';

import { open } from '../src/commands/open';
import { EnderLinkError } from '../src/enderLink';

let said;
let spies;

beforeEach(() => {
	said = [];
	spies = ['log', 'warn', 'error'].map(level =>
		spyOn(console, level).mockImplementation((...args) => said.push(args.join(' '))),
	);
});

afterEach(() => {
	for (const spy of spies) spy.mockRestore();
});

/** Everything ender open can reach, recorded: a link can only start ender web and show a page in the browser. */
const world = ({ answers = [true], browsed = true, key = 'k1' } = {}) => {
	const did = { asked: 0, keyRead: 0, started: [], browsed: [], notified: [] };

	return {
		did,
		with: {
			answering: async () => answers[Math.min(did.asked++, answers.length - 1)],
			start: (argv, log) => did.started.push({ argv, log }),
			browse: async url => {
				did.browsed.push(url);

				return browsed;
			},
			notify: async (...message) => did.notified.push(message),
			pause: async () => {},
			log: '/cache/web.log',
			keyed: async () => (Array.isArray(key) ? key[Math.min(did.keyRead++, key.length - 1)] : (key ?? undefined)),
			works: async (port, tried) => tried === (Array.isArray(key) ? key.at(-1) : (key ?? undefined)),
		},
	};
};

describe('ender open', () => {
	test("shows a mod's page in the ender web already running, and installs nothing", async () => {
		const { did, with: reach } = world();

		expect(await open({ positionals: ['ender://mod/github/CaffeineMC/sodium'] }, reach)).toBe(0);
		expect(did.started).toEqual([]);
		expect(did.browsed).toEqual(['http://localhost:7460/mod/github/CaffeineMC/sodium#ender-key=k1']);
		expect(said.join('\n')).toContain('nothing is installed until you press Install there');
	});

	test("says the page cannot install anything when ender web's key cannot be read, rather than failing on Install", async () => {
		const { did, with: reach } = world({ key: null });

		expect(await open({ positionals: ['ender://mod/github/a/b'] }, reach)).toBe(0);
		expect(did.browsed).toEqual(['http://localhost:7460/mod/github/a/b']);
		expect(said.join('\n')).toMatch(/key is not in .*web-7460\.key, so the page cannot install anything/);
	});

	test('waits for the key of the ender web it started, past the one a run before left behind', async () => {
		const { did, with: reach } = world({ answers: [false, true], key: ['stale', 'stale', 'fresh'] });

		await open({ positionals: ['ender://mod/github/a/b'] }, reach);

		expect(did.started).toHaveLength(1);
		expect(did.browsed).toEqual(['http://localhost:7460/mod/github/a/b#ender-key=fresh']);
	});

	test('a pack waits for its Import button, on the port asked', async () => {
		const { did, with: reach } = world();

		await open({ rest: ['ender://pack/modrinth/someone/pack'], flags: { port: 8000 } }, reach);

		expect(did.browsed).toEqual(['http://localhost:8000/pack/modrinth/someone/pack#ender-key=k1']);
		expect(said.join('\n')).toContain('until you press Import as an instance there');
	});

	test('starts ender web in the background when none answers, saying so before the wait', async () => {
		const { did, with: reach } = world({ answers: [false, false, true] });

		await open({ positionals: ['ender://mod/github/a/b'] }, reach);

		expect(did.started).toHaveLength(1);
		expect(did.started[0].argv.slice(-5)).toEqual(['web', '--port', '7460', '--no-open', '--until-idle']);
		expect(did.started[0].log).toBe('/cache/web.log');
		expect(said[0]).toContain('Starting ender web on port 7460, which can take a few seconds');
		expect(did.browsed).toHaveLength(1);
	});

	test('an ender web that never answers is said, where it logged, to the terminal and the desktop', async () => {
		const { did, with: reach } = world({ answers: [false] });

		await expect(open({ positionals: ['ender://mod/github/a/b'] }, reach)).rejects.toThrow(
			'ender web did not answer on port 7460 within 15 seconds; what it said is in /cache/web.log',
		);
		expect(did.notified).toHaveLength(1);
		expect(did.browsed).toEqual([]);
	});

	test('a link it refuses starts nothing and opens nothing, and the desktop hears why', async () => {
		const { did, with: reach } = world({ answers: [false] });

		await expect(open({ positionals: ['ender://mod/github/../etc'] }, reach)).rejects.toBeInstanceOf(EnderLinkError);
		expect(did.asked).toBe(0);
		expect(did.started).toEqual([]);
		expect(did.browsed).toEqual([]);
		expect(did.notified[0][1]).toContain('".." is not a name the index has');
	});

	test('takes exactly one link', async () => {
		const { did, with: reach } = world();

		await expect(open({ positionals: [] }, reach)).rejects.toThrow('takes one ender:// link');
		await expect(open({ positionals: ['ender://mod/github/a/b', 'ender://mod/github/c/d'] }, reach)).rejects.toThrow(
			'it was given 2',
		);
		expect(did.browsed).toEqual([]);
	});

	test('prints the address when no browser opens, and opens none with --no-open', async () => {
		const missing = world({ browsed: false });

		await open({ positionals: ['ender://mod/github/a/b'] }, missing.with);
		expect(said).toContain('http://localhost:7460/mod/github/a/b#ender-key=k1');
		expect(said.join('\n')).toContain('No browser opened');

		const quiet = world();

		await open({ positionals: ['ender://mod/github/a/b'], flags: { open: false } }, quiet.with);
		expect(quiet.did.browsed).toEqual([]);
	});
});
