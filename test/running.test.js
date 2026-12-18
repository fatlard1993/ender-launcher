import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { desktopNotifier, fromDesktop } from '../src/notify';
import { AlreadyRunning, claimLaunch, gameRunningIn, holderAlive, ownPid } from '../src/running';

let root, proc, gameDir, path;

const exists = place =>
	stat(place).then(
		() => true,
		() => false,
	);

/** A /proc with one process: its comm, and its cwd as a link, the two things gameRunningIn reads. */
const fakeProcess = async (pid, comm, cwd) => {
	await mkdir(join(proc, String(pid)), { recursive: true });
	await writeFile(join(proc, String(pid), 'comm'), `${comm}\n`);
	await symlink(cwd, join(proc, String(pid), 'cwd'));
};

const deadPid = async () => {
	const child = Bun.spawn(['true']);

	await child.exited;

	return child.pid;
};

beforeEach(async () => {
	root = await mkdtemp(join(tmpdir(), 'ender-running-'));
	proc = join(root, 'proc');
	gameDir = join(root, 'game');
	path = join(root, 'instance', 'running.json');
	await mkdir(proc);
	await mkdir(gameDir);
});

afterEach(async () => {
	await rm(root, { recursive: true, force: true });
});

describe('claimLaunch', () => {
	test('a second launch while the first is still updating is refused', async () => {
		const release = await claimLaunch('suite', gameDir, { proc, path });

		await expect(claimLaunch('suite', gameDir, { proc, path })).rejects.toBeInstanceOf(AlreadyRunning);
		await expect(claimLaunch('suite', gameDir, { proc, path })).rejects.toThrow(/already starting/);

		await release();

		expect(await exists(path)).toBe(false);
	});

	test('a claim left by an ender that is gone is taken over', async () => {
		await mkdir(join(root, 'instance'));
		await writeFile(path, JSON.stringify({ pid: await deadPid(), at: Date.now() }));

		const release = await claimLaunch('suite', gameDir, { proc, path });

		expect(JSON.parse(await readFile(path, 'utf8')).pid).toBe(process.pid);

		await release();
	});

	test('an unreadable claim is taken over', async () => {
		await mkdir(join(root, 'instance'));
		await writeFile(path, 'not json');

		await (
			await claimLaunch('suite', gameDir, { proc, path })
		)();
	});

	test('a game open in the game directory is refused, naming its pid, and leaves no claim behind', async () => {
		await fakeProcess(4242, 'java', join(gameDir, 'saves'));

		const refused = claimLaunch('suite', gameDir, { proc, path });

		await expect(refused).rejects.toMatchObject({ holder: { game: 4242 } });
		await expect(refused).rejects.toThrow(/already open/);
		expect(await exists(path)).toBe(false);
	});

	test('release leaves a claim that another process holds', async () => {
		const release = await claimLaunch('suite', gameDir, { proc, path });

		await writeFile(path, JSON.stringify({ pid: process.pid + 1, at: Date.now() }));
		await release();

		expect(await exists(path)).toBe(true);
	});
});

describe('gameRunningIn', () => {
	test('finds a java in the directory or below it, and nothing else', async () => {
		await fakeProcess(10, 'bash', gameDir);
		await fakeProcess(11, 'java', `${gameDir}-other`);

		expect(await gameRunningIn(gameDir, proc)).toBeUndefined();

		await fakeProcess(12, 'java', gameDir);

		expect(await gameRunningIn(gameDir, proc)).toBe(12);
	});

	test('answers nothing where there is no /proc', async () => {
		expect(await gameRunningIn(gameDir, join(root, 'absent'))).toBeUndefined();
	});
});

describe('ownPid', () => {
	test("a sandboxed game names its window by its pid inside the sandbox, the last of NSpid's", async () => {
		await mkdir(join(proc, '4242'));
		await writeFile(join(proc, '4242', 'status'), 'Name:\tjava\nNSpid:\t4242\t3\n');
		await mkdir(join(proc, '4300'));
		await writeFile(join(proc, '4300', 'status'), 'Name:\tjava\nNSpid:\t4300\n');

		expect(await ownPid(4242, proc)).toBe(3);
		expect(await ownPid(4300, proc)).toBe(4300);
		expect(await ownPid(4400, proc)).toBe(4400);
	});
});

describe('holderAlive', () => {
	test('a live pid whose start differs is a reused pid, not the holder', async () => {
		await mkdir(join(proc, String(process.pid)));
		await writeFile(join(proc, String(process.pid), 'stat'), `${process.pid} (ender launch) S ${'0 '.repeat(18)}777 0`);

		expect(await holderAlive({ pid: process.pid, start: '777' }, proc)).toBe(true);
		expect(await holderAlive({ pid: process.pid, start: '778' }, proc)).toBe(false);
		expect(await holderAlive({ pid: await deadPid() }, proc)).toBe(false);
		expect(await holderAlive(undefined, proc)).toBe(false);
	});
});

describe('desktopNotifier', () => {
	const recorder = (stdout = '7\n') => {
		const calls = [];

		return { calls, run: async command => (calls.push(command), { code: 0, stdout }) };
	};

	test('each message after the first replaces it', async () => {
		const { calls, run } = recorder();
		const notify = desktopNotifier({ enabled: true, platform: 'linux', run });

		await notify('Starting suite', 'Updating mods first', { sticky: true });
		await notify('Opening suite', 'Minecraft is loading');

		expect(calls[0]).toContain('--expire-time=0');
		expect(calls[0].some(part => part.startsWith('--replace-id'))).toBe(false);
		expect(calls[1]).toContain('--replace-id=7');
		expect(calls[1].slice(-2)).toEqual(['Opening suite', 'Minecraft is loading']);
	});

	test('sends nothing when disabled or off Linux, and survives a missing notify-send', async () => {
		const { calls, run } = recorder();

		await desktopNotifier({ enabled: false, platform: 'linux', run })('a', 'b');
		await desktopNotifier({ enabled: true, platform: 'darwin', run })('a', 'b');
		await desktopNotifier({
			enabled: true,
			platform: 'linux',
			run: () => {
				throw new Error('ENOENT');
			},
		})('a', 'b');

		expect(calls).toEqual([]);
	});

	test('is wanted from a desktop button, not from a terminal or an ender web job', () => {
		expect(fromDesktop({ DISPLAY: ':0' }, false)).toBe(true);
		expect(fromDesktop({ DISPLAY: ':0' }, true)).toBe(false);
		expect(fromDesktop({ DISPLAY: ':0', ENDER_JOB: '1' }, false)).toBe(false);
		expect(fromDesktop({}, false)).toBe(false);
	});
});
