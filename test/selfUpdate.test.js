import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { version } from '../package.json';
import { outsideGit } from '../src/gitOutside';
import { pullCheckout, relaunchCommand, replaceBinary, upgradeBeforeLaunch } from '../src/selfUpdate';

const git = (cwd, ...args) => {
	const run = Bun.spawnSync(['git', ...args], {
		cwd,
		env: {
			...outsideGit(),
			GIT_AUTHOR_NAME: 't',
			GIT_AUTHOR_EMAIL: 't@t',
			GIT_COMMITTER_NAME: 't',
			GIT_COMMITTER_EMAIL: 't@t',
		},
	});

	if (run.exitCode !== 0) throw new Error(run.stderr.toString());

	return run.stdout.toString().trim();
};

describe('a checkout brought up to date before a launch', () => {
	let root;

	beforeAll(async () => {
		root = await mkdtemp(join(tmpdir(), 'ender-self-update-'));
		git(root, 'init', '-q', '--bare', '-b', 'main', 'origin.git');
		git(root, 'clone', '-q', 'origin.git', 'author');
		await Bun.write(join(root, 'author', 'a'), '1');
		git(join(root, 'author'), 'add', 'a');
		git(join(root, 'author'), 'commit', '-qm', 'one');
		git(join(root, 'author'), 'push', '-q', 'origin', 'HEAD:main');
		git(root, 'clone', '-q', 'origin.git', 'player');
	});

	afterAll(() => rm(root, { recursive: true, force: true }));

	test('moves by fast-forward to what its remote has, installs, and says it moved; says not when there was nothing', async () => {
		const installed = [];
		const install = async directory => installed.push(directory);
		const player = join(root, 'player');

		expect(await pullCheckout(player, { install })).toBe(false);
		expect(installed).toEqual([]);

		await Bun.write(join(root, 'author', 'a'), '2');
		git(join(root, 'author'), 'commit', '-qam', 'two');
		git(join(root, 'author'), 'push', '-q', 'origin', 'HEAD:main');

		expect(await pullCheckout(player, { install })).toBe(true);
		expect(installed).toEqual([player]);
		expect(await Bun.file(join(player, 'a')).text()).toBe('2');
	});

	test('one with commits of its own that the remote has passed is left as it is, and says why', async () => {
		const player = join(root, 'player');
		const head = git(player, 'rev-parse', 'HEAD');

		await Bun.write(join(player, 'b'), 'mine');
		git(player, 'add', 'b');
		git(player, 'commit', '-qm', 'mine');
		await Bun.write(join(root, 'author', 'a'), '3');
		git(join(root, 'author'), 'commit', '-qam', 'three');
		git(join(root, 'author'), 'push', '-q', 'origin', 'HEAD:main');

		const mine = git(player, 'rev-parse', 'HEAD');

		expect(mine).not.toBe(head);
		await expect(pullCheckout(player, { install: async () => {} })).rejects.toThrow();
		expect(git(player, 'rev-parse', 'HEAD')).toBe(mine);
	});
});

describe("a checkout brought up to date from inside another repository's hook", () => {
	let root;

	beforeAll(async () => {
		root = await mkdtemp(join(tmpdir(), 'ender-self-update-hook-'));
		git(root, 'init', '-q', '--bare', '-b', 'main', 'origin.git');
		git(root, 'clone', '-q', 'origin.git', 'author');
		await Bun.write(join(root, 'author', 'a'), '1');
		git(join(root, 'author'), 'add', 'a');
		git(join(root, 'author'), 'commit', '-qm', 'one');
		git(join(root, 'author'), 'push', '-q', 'origin', 'HEAD:main');
		git(root, 'clone', '-q', 'origin.git', 'player');
		git(root, 'init', '-q', '-b', 'main', 'decoy');
		await Bun.write(join(root, 'decoy', 'd'), 'decoy');
		git(join(root, 'decoy'), 'add', 'd');
		git(join(root, 'decoy'), 'commit', '-qm', 'decoy');
	});

	afterAll(() => rm(root, { recursive: true, force: true }));

	test('pulls the checkout it names, not the repository GIT_DIR points at', async () => {
		const player = join(root, 'player');
		const decoy = join(root, 'decoy');
		const decoyHead = git(decoy, 'rev-parse', 'HEAD');

		await Bun.write(join(root, 'author', 'a'), '2');
		git(join(root, 'author'), 'commit', '-qam', 'two');
		git(join(root, 'author'), 'push', '-q', 'origin', 'HEAD:main');

		// Bun hands a child the environment its process started with, so the hook's variables are set at the start.
		const pulled = Bun.spawnSync(
			[
				process.execPath,
				'-e',
				`import { pullCheckout } from ${JSON.stringify(join(import.meta.dir, '..', 'src', 'selfUpdate.js'))};
				await pullCheckout(${JSON.stringify(player)}, { install: async () => {} });`,
			],
			{ env: { ...outsideGit(), GIT_DIR: join(decoy, '.git'), GIT_WORK_TREE: decoy } },
		);

		expect(pulled.stderr.toString()).toBe('');
		expect(git(decoy, 'rev-parse', 'HEAD')).toBe(decoyHead);
		expect(git(decoy, 'status', '--porcelain')).toBe('');
		expect(await Bun.file(join(player, 'a')).text()).toBe('2');
	});
});

describe('a release binary brought up to date before a launch', () => {
	test('is replaced only when the newest release is another version', async () => {
		const replaced = [];
		const replace = async args => replaced.push(args);

		expect(await replaceBinary({ latest: async () => ({ version }), replace })).toBe(false);
		expect(replaced).toEqual([]);
		expect(await replaceBinary({ latest: async () => ({ version: '99.0.0' }), replace })).toBe(true);
		expect(replaced).toEqual([{ flags: {} }]);
	});
});

describe('bringing ender up to date before a launch', () => {
	test('goes the way it was installed, leaves Homebrew and system packages to their own, and never stops the launch', async () => {
		const asked = [];
		const pull = async directory => (asked.push(['pull', directory]), true);
		const replace = async () => (asked.push(['replace']), true);

		expect(await upgradeBeforeLaunch({ who: 'checkout', checkout: '/ender', pull, replace })).toBe(true);
		expect(await upgradeBeforeLaunch({ who: 'self', pull, replace })).toBe(true);
		expect(await upgradeBeforeLaunch({ who: 'brew', pull, replace })).toBe(false);
		expect(await upgradeBeforeLaunch({ who: 'package', pull, replace })).toBe(false);
		expect(await upgradeBeforeLaunch({ who: 'scoop', pull, replace })).toBe(false);
		expect(asked).toEqual([['pull', '/ender'], ['replace']]);

		const offline = async () => {
			throw new Error('getaddrinfo ENOTFOUND api.github.com');
		};

		expect(await upgradeBeforeLaunch({ who: 'self', replace: offline })).toBe(false);
	});

	test('starts the same command again: Bun with its script for a checkout, the binary alone for a release', () => {
		expect(relaunchCommand(['bun', '/ender/index.js', 'launch', 'suite'], '/usr/bin/bun', 'checkout')).toEqual([
			'/usr/bin/bun',
			'/ender/index.js',
			'launch',
			'suite',
		]);
		expect(relaunchCommand(['/opt/ender', '/$bunfs/root/ender', 'launch', 'suite'], '/opt/ender', 'self')).toEqual([
			'/opt/ender',
			'launch',
			'suite',
		]);
	});
});
