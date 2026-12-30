import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { sleep, wake } from '../src/commands/serve';
import { askStatus } from '../src/doorman/ask';
import { takeOrders } from '../src/doorman/orders';
import { readRecord, writeRecord } from '../src/doorman/record';
import * as instances from '../src/instance';
import { ordersPath } from '../src/paths';
import { processStart } from '../src/running';

const ROOT = join(import.meta.dir, '..');

let home, previous, stops;

beforeEach(async () => {
	home = await mkdtemp(join(tmpdir(), 'ender-sleep-'));
	previous = process.env.ENDER_HOME;
	process.env.ENDER_HOME = home;
	stops = [];
});

afterEach(async () => {
	for (const stop of stops) await stop();
	if (previous === undefined) delete process.env.ENDER_HOME;
	else process.env.ENDER_HOME = previous;
	await rm(home, { recursive: true, force: true });
});

const serverInstance = (settings = {}) =>
	instances.create('house', { type: 'server', minecraft: '26.4', loader: { type: 'vanilla' }, ...settings });

/** Runs the command here, answering what it printed. */
const told = async (flags = {}, command = sleep) => {
	const lines = [];
	const { log, warn } = console;

	console.log = console.warn = (...parts) => lines.push(parts.join(' '));

	try {
		await command({ positionals: [], flags: { instance: 'house', ...flags } });
	} finally {
		Object.assign(console, { log, warn });
	}

	return lines.join('\n');
};

const toldToWake = () => told({}, wake);

const kept = async phase => writeRecord('house', { phase, pid: process.pid, start: await processStart(process.pid) });

describe('with no doorman keeping it', () => {
	test('a client, a server that is not running and one set never to sleep are each told apart', async () => {
		await instances.create('mine', { minecraft: '26.4', loader: { type: 'vanilla' } });
		await expect(told({ instance: 'mine' })).rejects.toThrow('mine is a client instance');

		await serverInstance();
		await expect(toldToWake()).rejects.toThrow('"ender server start house" starts it');

		if (process.platform === 'linux') await expect(told()).rejects.toThrow('house is not running');
		else if (process.platform === 'win32') await expect(told()).rejects.toThrow('on Windows');
		else await expect(told()).rejects.toThrow('ender set sleepAfter on');
	});

	test.if(process.platform === 'linux')(
		'a game running without sleeping says how to turn it on, or when it takes hold',
		async () => {
			const { gameDir } = await serverInstance();
			const java = join(home, 'java');

			await symlink(process.execPath, java);
			await mkdir(gameDir, { recursive: true });

			const game = Bun.spawn([java, '-e', 'setTimeout(() => {}, 30_000)'], { cwd: gameDir });

			stops.push(() => {
				game.kill();

				return game.exited;
			});

			await expect(told()).rejects.toThrow(
				'running without sleeping turned on. "ender set sleepAfter on --instance house"',
			);
			await instances.write({ ...(await instances.read('house')), sleepAfter: '2h' });
			await expect(told()).rejects.toThrow('takes hold the next time the server starts');
		},
	);
});

describe.if(process.platform !== 'win32')('what the doorman answers', () => {
	const answering = async (outcome, progress = []) => {
		const orders = [];

		await serverInstance({ sleepAfter: '2h' });
		await kept('up');
		stops.push(
			await takeOrders(ordersPath('house'), {
				async wake(order) {
					orders.push('wake');
					for (const one of progress) order.progress(one);

					return outcome;
				},
				async sleep(order) {
					orders.push(order.force);
					for (const one of progress) order.progress(one);

					return outcome;
				},
			}),
		);

		return orders;
	};

	test('already asleep is no failure', async () => {
		await answering({ state: 'asleep' });
		expect(await told()).toContain('house is already asleep');
	});

	test('a stop already under way is waited for', async () => {
		await answering({ state: 'asleep' }, [{ state: 'stopping', already: true }]);

		const said = await told();

		expect(said).toContain('already stopping, and sleeps once it has saved');
		expect(said).toContain('house is asleep; joining wakes it');
	});

	for (const [outcome, line] of [
		[
			{ state: 'occupied', online: 3, joining: 1, names: ['Steve', 'Alex'] },
			'house has 3 players on (Steve, Alex, 1 more) and 1 joining, so it stays up. --force',
		],
		[{ state: 'occupied', online: 1, joining: 0, names: [] }, 'house has 1 player on, so it stays up'],
		[{ state: 'occupied', online: 0, joining: 2, names: [] }, 'house has 2 joining, so it stays up'],
		[{ state: 'unanswered' }, 'does not answer who is on'],
		[{ state: 'starting', ready: 'in about 40 seconds' }, 'is still starting, ready in about 40 seconds'],
		[{ state: 'woken', by: 'Steve' }, 'but Steve joined meanwhile, so it is starting again'],
		[{ state: 'stopped' }, 'is being stopped altogether'],
		[{ state: 'closed' }, 'is down, with a notice on its port'],
	]) {
		test(`${line.slice(0, 50)} is a failure that says so`, async () => {
			await answering(outcome);
			await expect(told()).rejects.toThrow(line);
		});
	}

	test('a wake says how long, then that it is up, and reaches the doorman as one', async () => {
		const orders = await answering({ state: 'up' }, [
			{ state: 'stopping' },
			{ state: 'starting', ready: 'in about 40 seconds' },
		]);
		const said = await toldToWake();

		expect(said).toContain('still stopping, and starts again once it has saved');
		expect(said).toContain('house is starting, ready in about 40 seconds');
		expect(said).toContain('house is up');
		expect(orders).toEqual(['wake']);
	});

	test('a wake of a server already up is no failure', async () => {
		await answering({ state: 'up' });
		expect(await toldToWake()).toContain('house is already up');
	});

	for (const [outcome, line, progress] of [
		[{ state: 'failed' }, 'house could not start'],
		[undefined, 'house could not start', [{ state: 'starting', ready: 'in a minute or so' }]],
		[undefined, 'did not take the order'],
		[{ state: 'stopped' }, 'so it does not wake'],
		[{ state: 'closed' }, 'Stop the notice'],
	]) {
		test(`a wake answered ${JSON.stringify(outcome)}${progress ? ' after it began' : ''} fails: ${line}`, async () => {
			await answering(outcome, progress);
			await expect(toldToWake()).rejects.toThrow(line);
		});
	}

	test('a sleep undone by a wake says so', async () => {
		await answering({ state: 'woken' });
		await expect(told()).rejects.toThrow('stopped, but was told to wake meanwhile');
	});

	test('a stop that was not clean is said', async () => {
		await answering({ state: 'asleep', code: 137 });
		expect(await told()).toContain('stopped with 137');
	});

	test('--force reaches it, and nothing else does it', async () => {
		const orders = await answering({ state: 'asleep' });

		await told();
		await told({ force: true });
		expect(orders).toEqual([false, true]);
	});

	test('an ender that ends before it answers is no sleep', async () => {
		await answering(undefined);
		await expect(told()).rejects.toThrow('ended before the server was asleep');
	});

	test('one too old to take orders is said to be, unless its state already answers', async () => {
		await serverInstance({ sleepAfter: '2h' });
		await kept('up');
		await expect(told()).rejects.toThrow('takes no orders');
		await kept('asleep');
		expect(await told()).toContain('already asleep');
	});
});

test.if(process.platform !== 'win32')(
	'ender server sleep and wake reach a server another ender started, and sleep refuses while somebody is on',
	async () => {
		const { gameDir } = await serverInstance({ sleepAfter: '2h' });
		const java = join(home, 'java');
		const probe = Bun.serve({ port: 0, fetch: () => new Response() });
		const { port } = probe;

		await probe.stop(true);
		await mkdir(gameDir, { recursive: true });
		await writeFile(
			java,
			`#!/bin/sh\nexec "${process.execPath}" "${join(ROOT, 'test/fixtures/standInGame.js')}" "$@"\n`,
		);
		await chmod(java, 0o755);
		await instances.write({ ...(await instances.read('house')), javaPath: java });
		await writeFile(join(gameDir, 'server.jar'), '');
		await writeFile(join(gameDir, 'server.properties'), `online-mode=false\nserver-port=${port}\n`);
		await writeFile(join(gameDir, 'on'), '["Steve"]');
		// What an ender killed outright leaves behind
		await writeFile(ordersPath('house'), '');

		const ender = (...args) =>
			Bun.spawn(
				[process.execPath, '--preload', join(ROOT, 'test/fixtures/standInMojang.js'), join(ROOT, 'index.js'), ...args],
				{ env: { ...process.env, ENDER_HOME: home }, stdout: 'pipe', stderr: 'pipe' },
			);
		const asked = async what => {
			const child = ender('server', what, '-i', 'house');
			const [out, err] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);

			return { code: await child.exited, said: out + err };
		};

		const start = ender('server', 'start', 'house');

		stops.push(() => {
			start.kill();

			return start.exited;
		});

		const deadline = Date.now() + 15_000;

		while ((await readRecord('house')).phase !== 'up') {
			if (Date.now() > deadline) throw new Error('never up');
			await Bun.sleep(50);
		}

		const refused = await asked('sleep');

		expect(refused.said).toContain('house has 1 player on (Steve), so it stays up');
		expect(refused.code).toBe(1);
		expect(await Bun.file(join(gameDir, 'saved')).exists()).toBe(false);

		await writeFile(join(gameDir, 'on'), '[]');

		const slept = await asked('sleep');

		expect(slept.said).toContain('house is asleep');
		expect(slept.code).toBe(0);
		expect(await Bun.file(join(gameDir, 'saved')).exists()).toBe(true);
		expect((await readRecord('house')).phase).toBe('asleep');
		expect((await askStatus(port)).description.extra.at(-1).text).toBe('Sleeping, join to wake it');

		const woken = await asked('wake');

		expect(woken.said).toContain('house is up');
		expect(woken.code).toBe(0);
		expect((await askStatus(port)).description).toBe('A stand-in');

		start.kill();
		await start.exited;
		expect(await Bun.file(ordersPath('house')).exists()).toBe(false);
	},
	30_000,
);
