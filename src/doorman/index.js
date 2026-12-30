import { connect, createServer } from 'node:net';

import { plural } from '../out';
import { askStatus, isListening } from './ask';
import { isBannedAddress, mayWake } from './guests';
import {
	connectionId,
	INTENT,
	LEGACY_PING,
	loginRefusal,
	packet,
	readHandshake,
	readLoginStart,
	readPacket,
	statusAnswer,
} from './protocol';

const SECOND = 1000;
const MINUTE = 60 * SECOND;

/** Connections still saying what they want, or waiting for the game; past these a new one is dropped. */
export const MOST_AT_THE_DOOR = 256;

const TIMES = {
	/** How long a connection has to say what it wants. */
	greeting: 10 * SECOND,
	/** A client gives up a login after 30 seconds, so one is held only when the game should be ready well before. */
	holdWhenWithin: 20 * SECOND,
	holdFor: 25 * SECOND,
	/** How often a running game is asked who is on, and a starting one whether it is ready. */
	idleCheck: 15 * SECOND,
	readyCheck: SECOND / 2,
	/** A stop past this is stuck: systemd by itself would have killed it at 90 seconds. */
	stop: 3 * MINUTE,
	/** What a name's second wake in a row that nobody came in on costs it, doubling to the longest. */
	cooldown: 10 * MINUTE,
	longestCooldown: 120 * MINUTE,
};

const COLOURS = { asleep: 'gray', starting: 'yellow', stopping: 'gray', closed: 'red' };

/** Every name no one vouched for shares one count of wasted wakes, since the next could always be another. */
const ANYBODY = '*';

/** A wake nobody joined for: no name to tell of, and none to charge when nobody comes. */
const BY_HAND = {};

const inWords = ms => {
	const seconds = Math.ceil(ms / (5 * SECOND)) * 5;

	if (seconds < 90) return `${Math.max(seconds, 5)} seconds`;

	const minutes = Math.ceil(seconds / 60);

	return minutes % 60 === 0 ? plural(minutes / 60, 'hour') : plural(minutes, 'minute');
};

const plainText = component => {
	if (typeof component === 'string') return component;
	if (Array.isArray(component)) return component.map(plainText).join('');

	return `${component?.text ?? ''}${plainText(component?.extra ?? [])}`;
};

/** The list shows two lines, so the server's name keeps one and what the doorman says takes the other. */
const described = (own, line, color) => {
	const [first] = plainText(own ?? '').split('\n');

	return { text: '', extra: [plainText(own ?? '').includes('\n') || !own ? first : own, '\n', { text: line, color }] };
};

/** A loopback address of its own for each player, so banning one by address in the game does not ban them all. */
export const loopbackFor = address => {
	const [a, b, c] = new Bun.CryptoHasher('sha256').update(address).digest();

	return `127.${(a % 254) + 1}.${b}.${(c % 254) + 1}`;
};

const addressOf = socket => (socket.remoteAddress ?? '').replace(/^::ffff:/, '');

/**
 * Keeps a server's port for as long as it runs. While the game is up every connection passes through to it, on a port
 * of its own; once it has been empty for `sleepAfter` it is stopped, and the doorman answers the list and wakes it for
 * a join. The port never changes hands, so there is no moment nobody is behind it, and only the doorman lets anyone
 * in, so nobody arrives between its last look and the stop.
 *
 * `startGame(port)` starts the game there and answers `{ stop, kill, exited, sleepAfter }`. `record` is what outlasts
 * this process: how long starts took, what the game last told the list, who woke it for nothing. `closed` is a notice
 * to give everybody instead, starting nothing.
 */
export const openDoorman = async ({
	port,
	host,
	gameDir,
	properties = {},
	minecraft,
	wokenBy,
	startGame,
	record = {},
	save = async () => {},
	say = () => {},
	complain = say,
	closed,
	times: givenTimes,
}) => {
	const times = { ...TIMES, ...givenTimes };
	const gameHost = host || '127.0.0.1';
	// Only Linux answers on every 127.x.y.z without being set up to
	const ownLoopbacks = process.platform === 'linux' && gameHost === '127.0.0.1';
	const statusOn = properties['enable-status'] !== 'false';
	const allowedIds = (properties['allowed-connection-ids'] ?? '').split(',').flatMap(id => id.trim() || []);
	const atTheDoor = new Set();
	const passing = new Set();
	const logins = new Set();
	const held = new Set();
	const timers = new Set();
	const { promise: finished, resolve: finish } = Promise.withResolvers();

	let phase;
	let game;
	let gamePort;
	let startedAt;
	let stoppingAt;
	let emptySince;
	let wokenFor;
	let wokenByName;
	let sleeping;
	let starting;
	let anyoneCame = false;
	let wakeNext;
	let over = false;
	let unanswered = false;

	const later = (run, ms) => {
		const timer = setTimeout(() => {
			timers.delete(timer);
			run();
		}, ms);

		timers.add(timer);

		return timer;
	};

	const pause = ms => new Promise(resolve => later(resolve, ms));

	const enter = async next => {
		phase = next;
		record.phase = next;
		await save(record).catch(error => complain(`What the doorman keeps could not be saved: ${error.message}`));
	};

	const usualStart = () => (record.starts?.length ? Math.max(...record.starts.slice(-3)) : undefined);

	/** How long until the game should let people in, from how long its last starts took; undefined before the first. */
	const untilReady = () => {
		const start = usualStart();

		if (start === undefined) return undefined;
		if (phase === 'asleep') return start;
		if (phase === 'stopping') return Math.max(0, (record.stopTook ?? 0) - (Date.now() - stoppingAt)) + start;

		return start - (Date.now() - startedAt);
	};

	const isBanned = address => isBannedAddress(gameDir, address, ...(ownLoopbacks ? [loopbackFor(address)] : []));

	const inAbout = () => {
		const left = untilReady();

		if (left === undefined) return 'in a minute or so';

		return left <= 0 ? 'in a few seconds' : `in about ${inWords(left)}`;
	};

	const listLine = () => {
		if (phase === 'closed') return closed;
		if (phase === 'starting')
			return record.failedAt ? 'Its last start failed, trying again' : `Starting, ready ${inAbout()}`;
		if (phase === 'stopping' && wakeNext) return `Starting again, ready ${inAbout()}`;

		return 'Sleeping, join to wake it';
	};

	const listStatus = protocol => {
		const last = record.status ?? {};

		return {
			...last,
			version: last.version ?? { name: minecraft ?? 'Minecraft', protocol },
			players: { max: last.players?.max ?? (Number(properties['max-players']) || 20), online: 0 },
			description: described(last.description ?? properties.motd, listLine(), COLOURS[phase]),
		};
	};

	const turnAway = (socket, reason) => {
		held.delete(socket);
		logins.delete(socket);
		clearTimeout(socket.greeting);
		socket.end(loginRefusal(reason));
		// Read on, or the client's own goodbye is never seen; one that says none is dropped
		socket.resume();
		socket.greeting = later(() => socket.destroy(), times.greeting);
	};

	/** Joins a connection to the game, giving it first what the doorman has already read. */
	const passThrough = (socket, sent) => {
		clearTimeout(socket.greeting);
		atTheDoor.delete(socket);
		held.delete(socket);
		passing.add(socket);

		const inside = connect({
			port: gamePort,
			host: gameHost,
			...(ownLoopbacks ? { localAddress: loopbackFor(addressOf(socket)) } : {}),
		});
		const part = () => {
			inside.destroy();
			socket.destroy();
		};

		inside.setNoDelay(true);
		inside.on('error', part);
		inside.on('close', part);
		socket.on('close', part);
		inside.write(sent);
		socket.pipe(inside);
		inside.pipe(socket);
	};

	const readiness = async () =>
		statusOn && allowedIds.length === 0
			? askStatus(gamePort, { host: gameHost, timeout: times.greeting })
			: (await isListening(gamePort, { host: gameHost })) || undefined;

	const keepStatus = status => {
		if (typeof status !== 'object') return;

		record.status = { ...status, players: { max: status.players?.max } };
	};

	const release = reason => {
		for (const socket of [...held]) {
			if (reason) turnAway(socket, reason);
			else {
				logins.add(socket);
				passThrough(socket, socket.sent);
			}
		}
	};

	const close = () => {
		over = true;
		for (const timer of timers) clearTimeout(timer);
		listener.close();
	};

	const end = async (code, reason) => {
		if (over) return;

		release(reason);
		close();
		await save({ ...record, phase: 'stopped' }).catch(() => {});
		// Those just told why have a moment to read it before the process, and their connection, go
		if (atTheDoor.size > 0) await Bun.sleep(100);
		for (const socket of [...atTheDoor, ...passing]) socket.destroy();
		finish(code);
	};

	const failed = async code => {
		record.failedAt = Date.now();
		complain('The server stopped before it was ready');
		await end(code || 1, 'The server could not start. Whoever runs it has the reason in its log.');
	};

	const freePort = () =>
		new Promise((resolve, reject) => {
			const probe = createServer();

			probe.on('error', reject);
			probe.listen(0, () => {
				const { port: free } = probe.address();

				probe.close(() => resolve(free));
			});
		});

	const startGameUp = async () => {
		startedAt = Date.now();
		anyoneCame = false;
		wakeNext = undefined;
		await enter('starting');

		let exit;

		try {
			gamePort = await freePort();
			game = await startGame(gamePort);
			game.exited.then(code => {
				exit = { code };
			});
		} catch (error) {
			complain(`The server could not be started: ${error.message}`);

			await failed(1);

			return { state: 'failed' };
		}

		if (over) {
			game.stop();

			return { state: 'stopped' };
		}

		let ready;

		while (!ready && !exit && !over) {
			ready = await readiness();
			if (!ready) await pause(times.readyCheck);
		}

		if (over) return { state: 'stopped' };

		if (exit) {
			await failed(exit.code);

			return { state: 'failed' };
		}

		record.starts = [...(record.starts ?? []), Date.now() - startedAt].slice(-5);
		delete record.failedAt;
		keepStatus(ready);
		emptySince = Date.now();
		phase = 'up';
		release();
		await enter('up');
		say(`Ready after ${inWords(Date.now() - startedAt)}; sleeps once empty for ${inWords(game.sleepAfter)}`);
		game.exited.then(code => phase === 'up' && end(code));

		const up = game;

		later(() => lookIn(up), times.idleCheck);

		return { state: 'up' };
	};

	/** Starts the game; `starting` is how that ends, for whoever asks while it does. */
	const start = () => (starting = startGameUp());

	const wasted = () => {
		if (wokenFor === undefined) return;

		record.wasted ??= {};

		if (anyoneCame) record.wasted = {};
		else record.wasted[wokenFor] = { count: (record.wasted[wokenFor]?.count ?? 0) + 1, at: Date.now() };

		wokenFor = undefined;
	};

	const stopToSleep = async why => {
		phase = 'stopping';
		stoppingAt = Date.now();
		say(`${why}, so the server is stopping to sleep`);
		wasted();

		const stuck = later(() => {
			complain(`The server has not stopped after ${inWords(times.stop)}, so it is killed; its last save may be short`);
			game.kill();
		}, times.stop);

		game.stop();
		await enter('stopping');

		const code = await game.exited;

		clearTimeout(stuck);
		if (over) return { state: 'stopped' };

		const unclean = [0, 143].includes(code) ? {} : { code };

		if (unclean.code !== undefined) complain(`The server stopped with ${code} on its way to sleep; its log says why`);

		record.stopTook = Date.now() - stoppingAt;
		game = undefined;

		if (wakeNext === undefined) await enter('asleep');
		else wake(wakeNext);

		if (phase !== 'asleep') return { state: 'woken', by: wokenByName, ...unclean };

		say('Asleep; somebody who has joined before wakes it by joining');

		return { state: 'asleep', ...unclean };
	};

	/** Stops the game in the turn it is called; `sleeping` is how that ends, for whoever asks while it stops. */
	const sleep = why => (sleeping = stopToSleep(why));

	const onlineIn = status => (typeof status === 'object' ? (status.players?.online ?? 0) : logins.size);

	/** Asks a running game who is on, and once it has been empty long enough, stops it in the same turn as the answer. */
	const lookIn = async looked => {
		if (game !== looked || phase !== 'up' || over) return;

		const status = await readiness();

		if (game !== looked || phase !== 'up' || over) return;

		if (status === undefined && !unanswered) {
			complain('The game does not answer who is on, so it is not put to sleep');
		}

		unanswered = status === undefined;

		const online = onlineIn(status);

		if (online > 0) anyoneCame = true;
		if (online > 0 || unanswered) emptySince = Date.now();

		keepStatus(status);

		const empty = Date.now() - emptySince;

		if (logins.size === 0 && empty >= game.sleepAfter) return sleep(`Empty for ${inWords(empty)}`);

		later(() => lookIn(looked), times.idleCheck);
	};

	/**
	 * Sleeps now rather than once empty for long enough, and answers how that went: `asleep`, `woken` by somebody who
	 * joined as it stopped, or what kept it from sleeping. Only `force` stops it with somebody on or at the door.
	 */
	const sleepNow = async ({ force = false, progress = () => {} } = {}) => {
		if (over) return { state: 'stopped' };

		if (phase === 'stopping') {
			progress({ state: 'stopping', already: true });

			return sleeping;
		}

		if (phase === 'starting') return { state: phase, ready: inAbout() };
		if (phase !== 'up') return { state: phase };

		const asked = game;

		progress({ state: 'asking' });

		const status = await readiness();

		if (over || phase !== 'up' || game !== asked) return sleepNow({ force, progress });

		const online = onlineIn(status);
		const joining = Math.max(0, logins.size - online);

		if (!force && online + joining > 0) {
			const names = (status?.players?.sample ?? []).flatMap(({ name }) => (/^\w{1,16}$/.test(name) ? name : []));

			return { state: 'occupied', online, joining, names };
		}

		if (!force && status === undefined) return { state: 'unanswered' };

		keepStatus(status);
		if (online > 0) anyoneCame = true;
		// Nobody is charged for a wake that was cut short on purpose
		if (!anyoneCame) wokenFor = undefined;

		const slept = sleep('Told to sleep');

		progress({ state: 'stopping' });

		return slept;
	};

	const wake = async by => {
		wokenFor = by.key;
		wokenByName = by.name;
		say(
			by === BY_HAND
				? 'Told to wake, so the server starts'
				: `${by.name} (${by.address}) is joining, so the server starts`,
		);
		await start();
	};

	/** Wakes the game without a join, and answers how that went once it is `up`; one still stopping starts again after. */
	const wakeNow = async ({ progress = () => {} } = {}) => {
		if (over) return { state: 'stopped' };
		if (phase === 'up' || phase === 'closed') return { state: phase };

		if (phase === 'stopping') {
			wakeNext ??= BY_HAND;
			progress({ state: 'stopping' });
			await sleeping;

			return wakeNow({ progress });
		}

		if (phase === 'asleep') wake(BY_HAND);

		progress({ state: 'starting', ready: inAbout() });

		return starting;
	};

	/** How long a name that keeps waking the server and never comes in has still to wait. */
	const coolingFor = key => {
		const { count = 0, at = 0 } = record.wasted?.[key] ?? {};

		if (count < 2) return 0;

		return at + Math.min(times.cooldown * 2 ** (count - 2), times.longestCooldown) - Date.now();
	};

	const hold = (socket, sent) => {
		clearTimeout(socket.greeting);
		socket.sent = sent;
		socket.pause();
		held.add(socket);
		socket.greeting = later(
			() => held.has(socket) && turnAway(socket, `The server is still starting. Come back ${inAbout()}.`),
			times.holdFor,
		);
	};

	const answerLogin = async (socket, sent, login) => {
		const address = addressOf(socket);

		if (phase === 'closed') return turnAway(socket, closed);

		const { answer, open } = await mayWake({ gameDir, properties, wokenBy }, login);

		if (over || socket.destroyed) return;
		if (answer === 'banned') return turnAway(socket, 'You are banned from this server.');

		if (phase === 'asleep' || (phase === 'stopping' && !wakeNext)) {
			if (answer === 'stranger') {
				say(
					`${JSON.stringify(login.name)} (${address}) tried to join and has not joined before, so the server sleeps on`,
				);

				return turnAway(
					socket,
					'The server is sleeping. Somebody who has joined before can wake it; once it is up, you can join.',
				);
			}

			const key = open ? ANYBODY : login.name.toLowerCase();
			const cooling = coolingFor(key);

			if (cooling > 0) {
				return turnAway(
					socket,
					`The server is sleeping. It was woken more than once and nobody stayed, so it can be woken again in ${inWords(cooling)}.`,
				);
			}

			const by = { name: login.name, address, key };

			if (phase === 'stopping') wakeNext = by;
			else wake(by);
		}

		if (phase === 'up') {
			logins.add(socket);

			return passThrough(socket, sent);
		}

		const left = untilReady();

		if (left === undefined || left <= times.holdWhenWithin) return hold(socket, sent);

		return turnAway(socket, `The server is starting. Come back ${inAbout()}.`);
	};

	/** Answers the list as the game would: its status, then an echo of the client's ping. */
	const answerList = (socket, received, from, protocol) => {
		let at = from;

		for (let next = readPacket(received, at); next; next = readPacket(received, at)) {
			if (next.id === 0 && !socket.toldStatus) {
				socket.toldStatus = true;
				socket.write(statusAnswer(listStatus(protocol)));
			} else return socket.end(next.id === 1 ? packet(1, next.body) : undefined);

			at = next.next;
		}

		return at;
	};

	const greet = socket => {
		if (over || atTheDoor.size >= MOST_AT_THE_DOOR) return socket.destroy();

		let received = Buffer.alloc(0);
		let read = 0;
		let shaken;

		atTheDoor.add(socket);
		socket.setNoDelay(true);
		socket.greeting = later(() => socket.destroy(), times.greeting);
		socket.on('error', () => socket.destroy());
		socket.on('close', () => {
			clearTimeout(socket.greeting);
			for (const set of [atTheDoor, passing, logins, held]) set.delete(socket);
		});

		const take = async chunk => {
			received = Buffer.concat([received, chunk]);

			if (!shaken) {
				if (received[0] === LEGACY_PING) {
					socket.off('data', listen);

					return phase === 'up' ? passThrough(socket, received) : socket.destroy();
				}

				const first = readPacket(received);

				if (!first) return;

				shaken = readHandshake(first);
				read = first.next;

				const joining = shaken.intent !== INTENT.status;

				if (phase === 'up') {
					socket.off('data', listen);
					socket.pause();
					// Counted before the wait below, so the game is not put to sleep under somebody at the door
					if (joining) logins.add(socket);

					const address = addressOf(socket);

					if (joining && (await isBanned(address))) {
						return turnAway(socket, 'You are banned from this server.');
					}

					if (socket.destroyed) return;
					if (joining && ownLoopbacks && properties['log-ips'] !== 'false') {
						say(`${address} is at the door; the game's log has them as ${loopbackFor(address)}`);
					}

					return passThrough(socket, received);
				}

				if (allowedIds.length > 0 && !allowedIds.includes(connectionId(shaken.host))) return socket.destroy();
			}

			if (shaken.intent === INTENT.status) {
				if (!statusOn) return socket.destroy();

				read = answerList(socket, received, read, shaken.protocol);

				return;
			}

			const login = readPacket(received, read);

			if (!login) return;

			socket.off('data', listen);
			socket.pause();

			const address = addressOf(socket);

			if (await isBanned(address)) {
				return turnAway(socket, 'You are banned from this server.');
			}

			await answerLogin(socket, received, readLoginStart(login));
		};
		const listen = chunk => take(chunk).catch(() => socket.destroy());

		socket.on('data', listen);
	};

	const listener = createServer(greet);

	await new Promise((resolve, reject) => {
		listener.once('error', error =>
			reject(
				error.code === 'EADDRINUSE'
					? new Error(`Port ${port} is taken, by this server already running or by another program`)
					: error,
			),
		);
		listener.listen({ port, ...(host ? { host } : {}) }, resolve);
	});

	if (closed) await enter('closed');
	else start();

	return {
		finished,
		port: listener.address().port,
		phase: () => phase,
		sleep: sleepNow,
		wake: wakeNow,
		/** Asked to stop from outside: a running game saves first. */
		async quit(code) {
			if (over) return finished;

			const running = game;

			release('The server is stopping.');
			close();
			running?.stop();
			await running?.exited;
			await save({ ...record, phase: 'stopped' }).catch(() => {});
			for (const socket of [...atTheDoor, ...passing]) socket.destroy();
			finish(code);

			return finished;
		},
	};
};
