import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { offlineUuid } from '../src/auth/offline';
import { loopbackFor, MOST_AT_THE_DOOR, openDoorman } from '../src/doorman';
import { askStatus } from '../src/doorman/ask';
import {
	connectionId,
	handshake,
	INTENT,
	packet,
	readPacket,
	readVarint,
	statusAnswer,
	text,
	varint,
} from '../src/doorman/protocol';
import { durationMs, sleepAfterFrom } from '../src/doorman/settings';

const PROTOCOL = 778;
const ICON = 'data:image/png;base64,iVBORw0KGgo=';
const SLEEP_AFTER = 150;

let gameDir, doorman, games, opened, said, saved;

/** A game: it answers the list with who is on, greets a login by name, and exits when stopped, all as slowly as told. */
const fakeGame = async (
	port,
	{ ready = 0, stops = 0, fails, online = () => 0, mute = () => false, answers = 0, sleepAfter = SLEEP_AFTER } = {},
) => {
	const { promise: exited, resolve: exit } = Promise.withResolvers();
	const game = { port, exited, exit, logins: [], from: [], stopped: 0, sleepAfter };
	const sockets = new Set();

	const server = createServer(socket => {
		let received = Buffer.alloc(0);

		sockets.add(socket);
		socket.on('error', () => {});
		socket.on('close', () => sockets.delete(socket));
		socket.on('data', async chunk => {
			received = Buffer.concat([received, chunk]);

			const first = readPacket(received);
			const second = first && readPacket(received, first.next);

			if (!second) return;

			received = Buffer.alloc(0);
			socket.removeAllListeners('data');

			if (second.body.length === 0) {
				if (mute()) return socket.destroy();
				if (answers > 0) await Bun.sleep(answers);

				socket.write(
					statusAnswer({
						version: { name: '26.4', protocol: PROTOCOL },
						players: { max: 7, online: online(), sample: [{ name: 'Alex', id: 'x' }] },
						description: 'The house',
						favicon: ICON,
					}),
				);

				return;
			}

			game.logins.push(second.body.toString('utf8', 1, 1 + second.body[0]));
			game.from.push(socket.remoteAddress);
			socket.write('welcome');
			socket.on('data', more => socket.write(more));
		});
	});

	const leave = code => {
		server.close();
		for (const socket of sockets) socket.destroy();
		exit(code);
	};

	game.stop = () => {
		game.stopped++;
		setTimeout(leave, stops, 143);
	};
	game.kill = () => leave(137);
	game.crash = leave;

	if (fails === undefined) setTimeout(() => server.listen(port), ready);
	else setTimeout(leave, ready, fails);

	return game;
};

const open = async ({ game = {}, ...options } = {}) => {
	doorman = await openDoorman({
		port: 0,
		gameDir,
		properties: { 'online-mode': 'false' },
		minecraft: '26.4',
		async startGame(port) {
			const given = Array.isArray(game) ? (game[games.length] ?? game.at(-1)) : game;
			const started = await fakeGame(port, given);

			games.push(started);

			return started;
		},
		save: async record => {
			saved = structuredClone(record);
		},
		say: line => said.push(line),
		...options,
		times: { idleCheck: 20, readyCheck: 10, ...options.times },
	});
	opened.push(doorman);

	return doorman;
};

const until = async (condition, what) => {
	const deadline = Date.now() + 5000;

	while (!(await condition())) {
		if (Date.now() > deadline) throw new Error(`never: ${what}`);
		await Bun.sleep(5);
	}
};

const phase = wanted => until(() => doorman.phase() === wanted, `${wanted}, still ${doorman.phase()}`);

const list = () => askStatus(doorman.port);

const line = async () => (await list()).description.extra.at(-1).text;

const greeting = (name, intent = INTENT.login) =>
	Buffer.concat([
		handshake({ protocol: PROTOCOL, host: 'localhost', port: doorman.port, intent }),
		packet(0, text(name), Buffer.from(offlineUuid(name).replaceAll('-', ''), 'hex')),
	]);

/** Joins as `name`: `reason` once turned away, or `welcome` once the game itself answered, the socket left open. */
const arrive = (name, from) =>
	new Promise(resolve => {
		const socket = connect({ port: doorman.port, host: '127.0.0.1', ...(from ? { localAddress: from } : {}) });
		let received = Buffer.alloc(0);

		socket.on('connect', () => socket.write(greeting(name)));
		socket.on('error', () => {});
		socket.on('data', chunk => {
			received = Buffer.concat([received, chunk]);

			if (received.toString() === 'welcome') {
				socket.removeAllListeners('data');

				return resolve({ welcome: true, socket });
			}

			const refusal = readPacket(received);

			if (refusal) {
				resolve({ reason: JSON.parse(refusal.body.toString('utf8', readVarint(refusal.body).next)).text, socket });
			}
		});
		socket.on('close', () => resolve({ socket }));
	});

const joined = async (...names) => {
	const folder = join(gameDir, 'world', 'players', 'data');

	await mkdir(folder, { recursive: true });
	await Promise.all(names.map(name => writeFile(join(folder, `${offlineUuid(name)}.dat`), '')));
};

const asleep = async options => {
	await open(options);
	await phase('asleep');
};

beforeEach(async () => {
	gameDir = await mkdtemp(join(tmpdir(), 'ender-doorman-'));
	games = [];
	opened = [];
	said = [];
	saved = undefined;
	await joined('Steve', 'Alex');
});

afterEach(async () => {
	await Promise.all(opened.map(one => one.quit(0)));
	await rm(gameDir, { recursive: true, force: true });
});

describe('a sleeping server', () => {
	test('is in the list as itself, with its icon and version, and a line saying to join', async () => {
		await asleep();

		const status = await list();

		expect(status.version).toEqual({ name: '26.4', protocol: PROTOCOL });
		expect(status.favicon).toBe(ICON);
		expect(status.players).toEqual({ max: 7, online: 0 });
		expect(status.description.extra[0]).toBe('The house');
		expect(status.description.extra.at(-1).text).toBe('Sleeping, join to wake it');
	});

	test('echoes the ping the list times it with', async () => {
		await asleep();

		const time = Buffer.from('12345678');
		const answer = await new Promise(resolve => {
			const socket = connect({ port: doorman.port, host: '127.0.0.1' });
			const chunks = [];

			socket.on('connect', () =>
				socket.write(
					Buffer.concat([
						handshake({ protocol: PROTOCOL, host: 'x', port: 1, intent: INTENT.status }),
						packet(0),
						packet(1, time),
					]),
				),
			);
			socket.on('data', chunk => chunks.push(chunk));
			socket.on('close', () => resolve(Buffer.concat(chunks)));
		});

		expect(answer.subarray(-10)).toEqual(packet(1, time));
	});

	test('sleeps through a flood of pings and answers every one', async () => {
		await asleep();

		for (let round = 0; round < 10; round++) {
			const answers = await Promise.all(Array.from({ length: 100 }, list));

			expect(answers.every(answer => answer?.version.protocol === PROTOCOL)).toBe(true);
		}

		expect(doorman.phase()).toBe('asleep');
		expect(games.length).toBe(1);
	});

	test('drops connections that say nothing, and past a limit does not take them', async () => {
		await asleep({ times: { greeting: 1500 } });

		const silent = [];

		// A few at a time: macOS and Windows refuse some of hundreds opened at once, and the door never fills
		while (silent.length < MOST_AT_THE_DOOR + 20) {
			await Promise.all(
				Array.from({ length: 23 }, () => {
					const socket = connect({ port: doorman.port, host: '127.0.0.1' });

					socket.on('error', () => {});
					silent.push(new Promise(resolve => socket.on('close', resolve)));

					return new Promise(resolve => socket.on('connect', resolve).on('close', resolve));
				}),
			);
		}

		await Bun.sleep(100);
		expect(await askStatus(doorman.port, { timeout: 100 })).toBeUndefined();
		await Promise.all(silent);
		expect((await list()).version.protocol).toBe(PROTOCOL);
	});

	test('is not woken or brought down by bytes that are no Minecraft', async () => {
		await asleep();

		for (const bytes of [
			'GET / HTTP/1.1\r\n\r\n',
			'\u0016\u0003\u0001',
			Buffer.alloc(9000, 0xff),
			Buffer.from([0xfe, 1]),
		]) {
			await new Promise(resolve => {
				const socket = connect({ port: doorman.port, host: '127.0.0.1' });

				socket.on('connect', () => socket.end(bytes));
				socket.on('error', () => {});
				socket.on('close', resolve);
			});
		}

		expect(doorman.phase()).toBe('asleep');
		expect(await line()).toContain('Sleeping');
	});

	test('answers no list where the game would not', async () => {
		await asleep({ properties: { 'online-mode': 'false', 'enable-status': 'false' } });

		expect(await list()).toBeUndefined();
	});
});

describe('a join', () => {
	test('wakes it, and is told how long from the starts before', async () => {
		await asleep({ record: { starts: [30_000, 38_000, 36_000] } });

		expect((await arrive('Steve')).reason).toBe('The server is starting. Come back in about 40 seconds.');
		await phase('up');
		expect(games.length).toBe(2);
		expect((await arrive('Steve')).welcome).toBe(true);
	});

	test('is held and let in when the start is a short one', async () => {
		await asleep({ game: { ready: 200 } });

		const { welcome, socket } = await arrive('Steve');

		expect(welcome).toBe(true);
		expect(games[1].logins).toEqual(['Steve']);
		socket.write('and on');
		expect(String(await new Promise(resolve => socket.once('data', resolve)))).toBe('and on');
	});

	test('held past what a client waits for is told to come back', async () => {
		await asleep({ game: [{}, { ready: 60_000 }], times: { holdFor: 50 } });

		expect((await arrive('Steve')).reason).toStartWith('The server is still starting. Come back');
	});

	test('of somebody who has not joined before wakes nothing, unless anyone may', async () => {
		await asleep();

		expect((await arrive('Stranger')).reason).toContain('Somebody who has joined before can wake it');
		expect(doorman.phase()).toBe('asleep');

		await asleep({ wokenBy: 'anyone' });

		expect((await arrive('Stranger')).welcome).toBe(true);
	});

	test("of a name only the game's own list of names still has wakes it", async () => {
		await writeFile(join(gameDir, 'usercache.json'), JSON.stringify([{ name: 'Kai', uuid: 'x' }]));
		await asleep();

		expect((await arrive('Kai')).welcome).toBe(true);
	});

	test('of anyone wakes a server nobody has joined yet', async () => {
		await rm(join(gameDir, 'world'), { recursive: true });
		await asleep();

		expect((await arrive('First')).welcome).toBe(true);
	});

	test('is judged by the whitelist alone where there is one', async () => {
		await writeFile(join(gameDir, 'whitelist.json'), JSON.stringify([{ uuid: 'x', name: 'Guest' }]));
		await asleep({ properties: { 'online-mode': 'false', 'white-list': 'true' } });

		expect((await arrive('Steve')).reason).toContain('sleeping');
		expect(doorman.phase()).toBe('asleep');
		expect((await arrive('guest')).welcome).toBe(true);
	});

	test('of a banned name or address is refused, asleep and up', async () => {
		const forever = { expires: 'forever' };

		await writeFile(join(gameDir, 'banned-players.json'), JSON.stringify([{ name: 'Alex', ...forever }]));
		await asleep();
		expect((await arrive('Alex')).reason).toBe('You are banned from this server.');

		await writeFile(join(gameDir, 'banned-ips.json'), JSON.stringify([{ ip: '127.0.0.1', ...forever }]));
		expect((await arrive('Steve')).reason).toBe('You are banned from this server.');
		expect(doorman.phase()).toBe('asleep');

		await open({ game: { online: () => 1 } });
		await phase('up');
		expect((await arrive('Steve')).reason).toBe('You are banned from this server.');
	});

	test('held, turned away and never hung up is hung up on', async () => {
		await asleep({ game: [{}, { ready: 60_000 }], times: { holdFor: 50, greeting: 100 } });

		const socket = connect({ port: doorman.port, host: '127.0.0.1', allowHalfOpen: true });
		const { promise: dropped, resolve: drop } = Promise.withResolvers();

		socket.on('data', () => {});
		socket.on('error', drop);
		socket.on('close', drop);
		socket.write(greeting('Steve'));

		const talking = setInterval(() => socket.write('still here'), 20);

		await Promise.race([dropped, Bun.sleep(2000).then(() => Promise.reject(new Error('still connected')))]).finally(
			() => clearInterval(talking),
		);
	});

	test('that keeps waking it and never comes in has to wait, and nobody else does', async () => {
		await asleep({ record: { starts: [60_000] } });

		for (const wakes of [2, 3]) {
			expect((await arrive('Steve')).reason).toContain('starting');
			await until(() => games.length === wakes, `wake ${wakes}`);
			await phase('asleep');
		}

		expect((await arrive('Steve')).reason).toContain('can be woken again in 10 minutes');
		expect(doorman.phase()).toBe('asleep');
		expect((await arrive('Alex')).welcome).toBe(true);
	});
});

describe('an empty server', () => {
	test('stops once it has been empty long enough, and not while anyone is on', async () => {
		let online = 1;

		await open({ game: { online: () => online } });
		await phase('up');
		await Bun.sleep(SLEEP_AFTER * 2);
		expect(doorman.phase()).toBe('up');

		online = 0;
		await phase('asleep');
		expect(games[0].stopped).toBe(1);
	});

	test('does not stop while a login is under way, which the game does not yet count', async () => {
		await open();
		await phase('up');

		const { socket } = await arrive('Steve');

		await Bun.sleep(SLEEP_AFTER * 2);
		expect(doorman.phase()).toBe('up');
		socket.destroy();
		await phase('asleep');
	});

	test('does not take pings for company', async () => {
		await open();
		await phase('up');

		const pings = setInterval(() => list(), 10);

		await phase('asleep').finally(() => clearInterval(pings));
	});

	test('is left running, with a word, when it does not say who is on', async () => {
		let mute = false;

		await open({ game: { mute: () => mute } });
		await phase('up');
		mute = true;
		await until(() => said.some(one => one.includes('does not answer who is on')), 'said so');
		await Bun.sleep(SLEEP_AFTER * 2);
		expect(doorman.phase()).toBe('up');
	});

	test('is killed when it will not stop, so the door does not stay shut', async () => {
		await open({ game: { stops: 60_000 }, times: { stop: 50 } });
		await phase('asleep');

		expect(said.join('\n')).toContain('so it is killed');
	});
});

describe('somebody arriving while it stops', () => {
	test('is told when to come back, and it starts again as soon as it has stopped', async () => {
		await open({ game: { stops: 200 }, record: { starts: [60_000] } });
		await phase('stopping');

		expect((await arrive('Steve')).reason).toMatch(/^The server is starting. Come back in about/);
		expect(await line()).toStartWith('Starting again');
		await until(() => games.length === 2, 'a second start');
		await phase('up');
		expect(games[0].logins).toEqual([]);
	});

	test('is let straight in when both are quick', async () => {
		await open({ game: { stops: 100 } });
		await phase('stopping');

		expect((await arrive('Steve')).welcome).toBe(true);
		expect(games[1].logins).toEqual(['Steve']);
	});

	test('is never refused a connection, whenever they come', async () => {
		await open({ game: { stops: 30, ready: 30 } });

		const answers = [];
		// A name may wake it for nothing only so often
		const names = ['Steve', 'Alex', 'Steve'];

		while (games.length < 4) {
			answers.push(await list());
			if (doorman.phase() === 'asleep') (await arrive(names[games.length - 1])).socket.destroy();
		}

		expect(answers.length).toBeGreaterThan(10);
		expect(answers.filter(answer => answer === undefined)).toEqual([]);
	});
});

describe('told to sleep', () => {
	const HOUR = 3_600_000;

	const up = async ({ game = {}, ...options } = {}) => {
		const games_ = Array.isArray(game) ? game : [game];

		await open({ ...options, game: games_.map(one => ({ sleepAfter: HOUR, ...one })) });
		await phase('up');
	};

	test('saves, sleeps and wakes on a join, without the wait', async () => {
		const progress = [];

		await up();
		expect(await doorman.sleep({ progress: one => progress.push(one.state) })).toEqual({ state: 'asleep' });
		expect(progress).toEqual(['asking', 'stopping']);
		expect(games[0].stopped).toBe(1);
		expect(saved.phase).toBe('asleep');
		expect(await line()).toBe('Sleeping, join to wake it');
		expect(await doorman.sleep()).toEqual({ state: 'asleep' });
		expect((await arrive('Steve')).welcome).toBe(true);
	});

	test('stays up with somebody on, naming them, unless forced', async () => {
		await up({ game: { online: () => 1 } });
		expect(await doorman.sleep()).toEqual({ state: 'occupied', online: 1, joining: 0, names: ['Alex'] });
		expect(doorman.phase()).toBe('up');
		expect(games[0].stopped).toBe(0);
		expect(await doorman.sleep({ force: true })).toEqual({ state: 'asleep' });
	});

	test('stays up for a join that arrives while the game is asked who is on', async () => {
		await up({ game: { answers: 150 } });

		const asked = doorman.sleep();

		await Bun.sleep(30);
		await arrive('Steve');
		expect(await asked).toMatchObject({ state: 'occupied', online: 0, joining: 1 });
		expect(games[0].stopped).toBe(0);
	});

	test('starts again for a join that arrives as it stops, and says for whom', async () => {
		await up({ game: { stops: 150 } });

		const asked = doorman.sleep();

		await phase('stopping');

		const other = doorman.sleep();

		expect((await arrive('Steve')).welcome).toBe(true);
		expect(await asked).toEqual({ state: 'woken', by: 'Steve' });
		expect(await other).toEqual({ state: 'woken', by: 'Steve' });
		expect(games[1].logins).toEqual(['Steve']);
	});

	test('stays up when the game does not say who is on, unless forced', async () => {
		let mute = false;

		await up({ game: { mute: () => mute } });
		mute = true;
		expect(await doorman.sleep()).toEqual({ state: 'unanswered' });
		expect(doorman.phase()).toBe('up');
		expect(await doorman.sleep({ force: true })).toEqual({ state: 'asleep' });
	});

	test('while it starts, is down for repairs or is being stopped, says which', async () => {
		await open({ game: { ready: 60_000 }, record: { starts: [40_000] } });
		await until(() => games.length === 1, 'a start');
		expect(await doorman.sleep()).toEqual({ state: 'starting', ready: 'in about 40 seconds' });
		doorman.quit(0);
		expect(await doorman.sleep()).toEqual({ state: 'stopped' });

		await open({ closed: 'Down for repairs', startGame: undefined });
		expect(await doorman.sleep()).toEqual({ state: 'closed' });
	});

	test('says so when it had to be killed', async () => {
		await up({ game: { stops: 60_000 }, times: { stop: 50 } });
		expect(await doorman.sleep()).toEqual({ state: 'asleep', code: 137 });
	});

	test('does not count against whoever woke it', async () => {
		await up({ record: { starts: [60_000] } });
		await doorman.sleep();

		for (const wakes of [2, 3]) {
			expect((await arrive('Steve')).reason).toContain('starting');
			await until(() => games.length === wakes, `wake ${wakes}`);
			await phase('up');
			await doorman.sleep();
		}

		expect(saved.wasted).toBeUndefined();
	});

	test('leaves no look at an earlier game behind to run beside the next', async () => {
		let asked = 0;
		const online = () => {
			asked++;

			return 1;
		};

		await up({ game: { online }, times: { idleCheck: 200 } });

		for (const wakes of [2, 3, 4]) {
			await doorman.sleep({ force: true });
			await arrive('Steve').then(({ socket }) => socket.destroy());
			await until(() => games.length === wakes, `wake ${wakes}`);
			await phase('up');
		}

		asked = 0;
		await Bun.sleep(500);
		expect(asked).toBeLessThanOrEqual(3);
	});
});

describe('told to wake', () => {
	test('starts without a join, and answers once players can come in', async () => {
		const progress = [];

		await asleep({ game: [{}, { ready: 60, sleepAfter: 3_600_000 }], record: { starts: [40_000] } });
		expect(await doorman.wake({ progress: one => progress.push(one) })).toEqual({ state: 'up' });
		expect(progress).toEqual([{ state: 'starting', ready: 'in about 40 seconds' }]);
		expect(games.length).toBe(2);
		expect(await doorman.wake()).toEqual({ state: 'up' });
		expect(games.length).toBe(2);
		expect((await arrive('Steve')).welcome).toBe(true);
	});

	test('while it stops, starts again once that is done, and whoever told it to sleep hears of it', async () => {
		await open({ game: { stops: 100, sleepAfter: 3_600_000 } });
		await phase('up');

		const slept = doorman.sleep();

		await phase('stopping');
		expect(await doorman.wake()).toEqual({ state: 'up' });
		expect(await slept).toEqual({ state: 'woken', by: undefined });
		expect(games.length).toBe(2);
	});

	test('twice at once starts one game', async () => {
		await asleep({ game: [{}, { ready: 60, sleepAfter: 3_600_000 }] });
		expect(await Promise.all([doorman.wake(), doorman.wake()])).toEqual([{ state: 'up' }, { state: 'up' }]);
		expect(games.length).toBe(2);
	});

	test('counts against nobody when nobody comes', async () => {
		await asleep();

		for (const wakes of [2, 3, 4]) {
			await doorman.wake();
			expect(games.length).toBe(wakes);
			await phase('asleep');
		}

		expect(saved.wasted).toBeUndefined();
	});

	test('says when the start fails, the port only holds a notice, or it is being stopped', async () => {
		await asleep({ game: [{}, { fails: 3 }] });
		expect(await doorman.wake()).toEqual({ state: 'failed' });
		expect(await doorman.wake()).toEqual({ state: 'stopped' });

		await open({ closed: 'Down for repairs', startGame: undefined });
		expect(await doorman.wake()).toEqual({ state: 'closed' });
	});
});

describe('a start that fails', () => {
	test('ends the doorman with its status, tells who waited, and is remembered', async () => {
		await asleep({ game: [{}, { fails: 3, ready: 100 }] });

		expect((await arrive('Steve')).reason).toStartWith('The server could not start.');
		expect(await doorman.finished).toBe(3);
		expect(saved.failedAt).toBeNumber();
		expect(saved.phase).toBe('stopped');
	});

	test('is a failure even when the game says 0', async () => {
		await open({ game: { fails: 0 } });

		expect(await doorman.finished).toBe(1);
	});

	test('is in the list line of the next, until one comes up', async () => {
		await open({ record: { failedAt: 1 }, game: { ready: 100, online: () => 1 } });

		expect(await line()).toBe('Its last start failed, trying again');
		await phase('up');
		await until(() => saved.phase === 'up', 'saved');
		expect(saved.failedAt).toBeUndefined();
	});

	test('leaves a crash of a running game to whoever restarts it', async () => {
		await open({ game: { online: () => 1 } });
		await phase('up');
		games[0].crash(1);

		expect(await doorman.finished).toBe(1);
	});
});

describe('a running game', () => {
	test('hears everything a player says after joining, however they send it', async () => {
		await open({ game: { online: () => 1 } });
		await phase('up');

		const { socket } = await arrive('Steve');
		const heard = [];

		socket.on('data', chunk => heard.push(chunk));

		for (const more of ['one ', 'two ', 'x'.repeat(200_000)]) {
			socket.write(more);
			await Bun.sleep(20);
		}

		await until(() => Buffer.concat(heard).length === 200_008, 'all of it came back');
	});

	test('sees each address as one of its own', async () => {
		await open({ game: { online: () => 1 } });
		await phase('up');
		await arrive('Steve');

		const seen = games[0].from[0].replace('::ffff:', '');

		expect(seen).toBe(process.platform === 'linux' ? loopbackFor('127.0.0.1') : '127.0.0.1');
		expect(loopbackFor('203.0.113.9')).not.toBe(loopbackFor('203.0.113.10'));
	});

	// A mod that lets a name in from where it was last seen would let in whoever was given that address next
	test.if(process.platform === 'linux')(
		"sees the same address for a player after a restart, and never another player's",
		async () => {
			const seen = async from => {
				await arrive('Steve', from);

				return games.at(-1).from.at(-1).replace('::ffff:', '');
			};

			await open({ game: { online: () => 1 } });
			await phase('up');

			const before = await seen('127.0.0.2');

			await doorman.quit(0);
			await open({ game: { online: () => 1 } });
			await phase('up');

			expect(games.length).toBe(2);
			expect(await seen('127.0.0.3')).not.toBe(before);
			expect(await seen('127.0.0.2')).toBe(before);
		},
	);

	test('keeps the addresses it has always given, which mods and bans have written down', () => {
		expect(loopbackFor('203.0.113.9')).toBe('127.217.97.184');
		expect(loopbackFor('203.0.113.10')).toBe('127.100.31.9');
	});

	test('is stopped and waited for when the doorman is', async () => {
		await open({ game: { stops: 100, online: () => 1 } });
		await phase('up');

		expect(await doorman.quit(143)).toBe(143);
		expect(games[0].stopped).toBe(1);
		expect(await games[0].exited).toBe(143);
	});
});

test('a notice tells the list and a join why, and starts nothing', async () => {
	await open({ closed: 'Down for repairs', startGame: undefined });

	expect(await line()).toBe('Down for repairs');
	expect((await arrive('Steve')).reason).toBe('Down for repairs');
});

test('a port already taken is said, before any game is started', async () => {
	await open({ game: { online: () => 1 } });

	await expect(open({ port: doorman.port })).rejects.toThrow('is taken');
	expect(games.length).toBeLessThan(2);
});

test('numbers and addresses are read as the game writes them', () => {
	expect(varint(-1)).toEqual(Buffer.from([0xff, 0xff, 0xff, 0xff, 0x0f]));
	expect(readVarint(varint(-1)).value).toBe(-1);
	expect(readVarint(Buffer.from([0x80]))).toBeUndefined();
	expect(connectionId('play.example.com?_id=a%20b&x')).toBe('a b');
	expect(connectionId('play.example.com')).toBeUndefined();
});

test('sleepAfter is a time, on for the usual or off', () => {
	expect(sleepAfterFrom('on')).toBe('2h');
	expect(sleepAfterFrom('off')).toBeUndefined();
	expect(durationMs(sleepAfterFrom('90'))).toBe(90 * 60_000);
	expect(durationMs('1.5h')).toBe(durationMs('90m'));
	for (const wrong of ['0', '-1', 'soon', '5d']) expect(() => sleepAfterFrom(wrong)).toThrow('sleepAfter is a time');
});
