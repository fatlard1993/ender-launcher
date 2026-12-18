import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { STORE_NAME, useStore } from '../src/secrets';
import { memoryStore, unreachableStore } from './secrets';

let home;
let previous;
let store;

beforeEach(async () => {
	home = await mkdtemp(join(tmpdir(), 'ender-credentials-'));
	previous = process.env.ENDER_HOME;
	process.env.ENDER_HOME = home;
	store = memoryStore();
	useStore(store);
});

afterEach(async () => {
	useStore(memoryStore());

	if (previous === undefined) delete process.env.ENDER_HOME;
	else process.env.ENDER_HOME = previous;

	await rm(home, { recursive: true, force: true });
});

const accountsModule = () => import('../src/auth/accounts');

const ACCESS = 'eyJhbGciOiJIUzI1NiJ9.eyJ4dWlkIjoiMjUzNTQwNTI5MDAwMDAwMCJ9.c2lnbmVkQnlNaW5lY3JhZnRTZXJ2aWNlcw';
const REFRESH = 'M.C507_BAY.0.U.-CgRefreshTokenThatSignsInAsAdaForNinetyDays';
const GITHUB = 'ghp_0123456789abcdefghijklmnopqrstuvwxyzAB';

const ada = (extra = {}) => ({
	kind: 'microsoft',
	name: 'Ada',
	uuid: 'a1',
	clientId: 'cid',
	refreshToken: REFRESH,
	token: ACCESS,
	expiresAt: Date.now() + 864e5,
	...extra,
});

const fileText = name => Bun.file(join(home, name)).text();

/** Runs `work` with every line ender prints or warns kept, and answers them as one text. */
const printed = async work => {
	const lines = [];
	const real = { log: console.log, warn: console.warn, error: console.error };
	const keep = (...args) => lines.push(args.join(' '));

	Object.assign(console, { log: keep, warn: keep, error: keep });

	try {
		const result = await work();

		return { text: lines.join('\n'), result };
	} finally {
		Object.assign(console, real);
	}
};

describe('Microsoft sign ins', () => {
	test("are kept in the system's credential store, and accounts.json holds none of their tokens", async () => {
		const accounts = await accountsModule();

		await accounts.writeAccounts({ active: 'Ada', accounts: { Ada: ada() } });

		const file = await fileText('accounts.json');

		expect(file).not.toContain(ACCESS);
		expect(file).not.toContain(REFRESH);
		expect([...store.kept.values()].join('\n')).toContain(REFRESH);
		expect((await accounts.resolveAccount()).token).toBe(ACCESS);
	});

	test('in an accounts.json from before are moved into the store on first read, and still play', async () => {
		await writeFile(join(home, 'accounts.json'), JSON.stringify({ active: 'Ada', accounts: { Ada: ada() } }));

		const accounts = await accountsModule();
		const resolved = await accounts.resolveAccount();

		expect(resolved.token).toBe(ACCESS);
		expect(resolved.refreshToken).toBe(REFRESH);
		expect(await fileText('accounts.json')).not.toContain(REFRESH);
		expect((await accounts.list()).map(account => account.name)).toEqual(['Ada']);
	});

	test('stay in accounts.json when there is no store to move them to, which ender says once, naming why', async () => {
		useStore(unreachableStore('libsecret not available'));
		await writeFile(join(home, 'accounts.json'), JSON.stringify({ active: 'Ada', accounts: { Ada: ada() } }));

		const accounts = await accountsModule();
		const first = await printed(() => accounts.resolveAccount());
		const second = await printed(() => accounts.resolveAccount());

		expect(first.result.token).toBe(ACCESS);
		expect(first.text).toContain('libsecret not available');
		expect(first.text).toContain(join(home, 'accounts.json'));
		expect(second.text).toBe('');
		expect(await fileText('accounts.json')).toContain(REFRESH);
	});

	test('kept in a file for want of a store move into it once there is one', async () => {
		useStore(unreachableStore());

		const accounts = await accountsModule();

		await printed(() => accounts.writeAccounts({ active: 'Ada', accounts: { Ada: ada() } }));
		expect(await fileText('accounts.json')).toContain(REFRESH);

		useStore(store);

		expect((await accounts.resolveAccount()).token).toBe(ACCESS);
		expect(await fileText('accounts.json')).not.toContain(REFRESH);
		expect(await fileText('accounts.json')).not.toContain('libsecret');
	});

	test('stay in the file when the store takes them but gives back something else, so none is lost', async () => {
		useStore({ ...store, get: async () => null });

		const accounts = await accountsModule();

		await printed(() => accounts.writeAccounts({ active: 'Ada', accounts: { Ada: ada() } }));

		expect(await fileText('accounts.json')).toContain(REFRESH);
		expect((await accounts.resolveAccount()).token).toBe(ACCESS);
	});

	test('in a store that cannot be reached any more are named as kept there, and are not dropped by a write', async () => {
		const accounts = await accountsModule();

		await accounts.writeAccounts({ active: 'Ada', accounts: { Ada: ada() } });
		await accounts.addOffline('Steve');

		useStore(unreachableStore('Cannot autolaunch D-Bus without X11 $DISPLAY'));

		await expect(accounts.resolveAccount('Ada')).rejects.toThrow('Cannot autolaunch D-Bus without X11 $DISPLAY');
		await accounts.use('Steve');

		useStore(store);

		expect((await accounts.resolveAccount('Ada')).token).toBe(ACCESS);
	});

	test('removed from the store go with their account', async () => {
		const accounts = await accountsModule();

		await accounts.writeAccounts({ active: 'Ada', accounts: { Ada: ada() } });
		await accounts.remove('Ada');

		expect(store.kept.size).toBe(0);
	});

	test('missing from the store ask for a sign in, by name', async () => {
		const accounts = await accountsModule();

		await accounts.writeAccounts({ active: 'Ada', accounts: { Ada: ada() } });
		store.kept.clear();

		await expect(accounts.resolveAccount()).rejects.toThrow('ender account add');
	});

	test('are said to be in the store or in the file, and why, by ender account status', async () => {
		const accounts = await accountsModule();
		const { status } = await import('../src/commands/account');

		await accounts.writeAccounts({ active: 'Ada', accounts: { Ada: ada() } });
		expect((await printed(status)).text).toMatch(new RegExp(`sign ins +kept in ${RegExp.escape(STORE_NAME)}`));

		useStore(unreachableStore('libsecret not available'));
		await printed(() => accounts.writeAccounts({ active: 'Ada', accounts: { Ada: ada() } }));

		const { text } = await printed(status);

		expect(text).toContain(join(home, 'accounts.json'));
		expect(text).toContain('libsecret not available');
	});
});

describe('the GitHub token', () => {
	const config = () => import('../src/config');

	test("is kept in the system's credential store, and config.json holds none of it", async () => {
		const { readConfig, updateConfig } = await config();

		await updateConfig({ githubToken: GITHUB });

		expect(await fileText('config.json')).not.toContain(GITHUB);
		expect((await readConfig()).githubToken).toBe(GITHUB);

		await updateConfig({ memory: { min: 512, max: 8192 } });
		expect((await readConfig()).githubToken).toBe(GITHUB);
	});

	test('in a config.json from before is moved into the store on first read', async () => {
		await writeFile(join(home, 'config.json'), JSON.stringify({ format: 1, githubToken: GITHUB }));

		const { readConfig } = await config();

		expect((await readConfig()).githubToken).toBe(GITHUB);
		expect(await fileText('config.json')).not.toContain(GITHUB);
	});

	test('stays in config.json when there is no store, which ender says once, naming why', async () => {
		useStore(unreachableStore('libsecret not available'));
		await writeFile(join(home, 'config.json'), JSON.stringify({ format: 1, githubToken: GITHUB }));

		const { readConfig } = await config();
		const first = await printed(() => readConfig());
		const second = await printed(() => readConfig());

		expect(first.result.githubToken).toBe(GITHUB);
		expect(first.text).toContain('libsecret not available');
		expect(second.text).toBe('');
		expect(await fileText('config.json')).toContain(GITHUB);
	});

	// Windows keeps no Unix mode: a profile's files are its owner's by its access lists
	test.skipIf(process.platform === 'win32')(
		'kept in config.json for want of a store is readable only by its owner',
		async () => {
			useStore(unreachableStore());

			const { updateConfig } = await config();

			await printed(() => updateConfig({ githubToken: GITHUB }));

			expect((await stat(join(home, 'config.json'))).mode & 0o777).toBe(0o600);
		},
	);

	test.skipIf(process.platform === 'win32')(
		'kept in config.json for want of a store is readable only by its owner from its first byte, under the umask most systems set',
		async () => {
			useStore(unreachableStore());

			const { updateConfig } = await config();
			// A file is made readable by everyone under it; nothing narrows config.json after it is written.
			const umask = process.umask(0o022);

			try {
				await printed(() => updateConfig({ githubToken: GITHUB }));
			} finally {
				process.umask(umask);
			}

			expect((await stat(join(home, 'config.json'))).mode & 0o777).toBe(0o600);
		},
	);

	test('unset is taken out of the store', async () => {
		const { readConfig, updateConfig } = await config();

		await updateConfig({ githubToken: GITHUB });
		await updateConfig({ githubToken: undefined });

		expect(store.kept.size).toBe(0);
		expect((await readConfig()).githubToken).toBeUndefined();
	});

	test('is never printed by ender config, set, read or listed', async () => {
		const { config: configCommand } = await import('../src/commands/settings');
		const set = await printed(() => configCommand({ positionals: ['githubToken', GITHUB] }));
		const read = await printed(() => configCommand({ positionals: ['githubToken'] }));
		const listed = await printed(() => configCommand({ positionals: [] }));

		for (const { text } of [set, read, listed]) expect(text).not.toContain(GITHUB);
		expect(listed.text).toMatch(new RegExp(`githubToken +kept in ${RegExp.escape(STORE_NAME)}`));
	});
});
