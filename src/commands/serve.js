import { openDoorman } from '../doorman';
import { giveOrder, takeOrders } from '../doorman/orders';
import { readRecord, stateOf, writeRecord } from '../doorman/record';
import { durationMs } from '../doorman/settings';
import * as instances from '../instance';
import { done, info, plural, step, warn } from '../out';
import { ordersPath } from '../paths';
import { holderAlive, processStart } from '../running';
import * as server from '../server';
import { settingsFor, targetInstance } from './context';
import { updateBeforeStart } from './mods';

/** Everything a server instance needs on disk, the EULA accepted as running it would. */
export const provisionServer = async manifest => {
	await server.acceptEula(manifest);
	await server.provision(manifest);
};

export const provision = async ({ positionals, flags }) => {
	const { manifest } = await targetInstance(flags.instance ?? positionals[0]);

	await provisionServer(manifest);

	done(`${manifest.name} is provisioned`);

	return 0;
};

/** What stops the doorman standing in front of this server, or undefined. */
const noDoorman = properties => {
	if (process.platform === 'win32') return 'ender has no way to ask a server to save and stop on Windows';
	if (properties['prevent-proxy-connections'] === 'true') {
		return 'prevent-proxy-connections refuses players who arrive through the doorman';
	}

	return undefined;
};

/** Runs the doorman until it is done or this process is told to stop, and answers the exit status. */
const attend = async (manifest, properties, options) => {
	const doorman = await openDoorman({
		port: Number(properties['server-port']) || 25565,
		host: properties['server-ip'],
		gameDir: manifest.gameDir,
		minecraft: manifest.minecraft,
		wokenBy: manifest.wokenBy,
		properties,
		record: { ...(await readRecord(manifest.name)), pid: process.pid, start: await processStart(process.pid) },
		save: record => writeRecord(manifest.name, record),
		say: step,
		complain: warn,
		...options,
	});

	// The command line's own answer to an interrupt is to exit at once, under a game still saving
	process.removeAllListeners('SIGINT');
	process.on('SIGINT', () => doorman.quit(130));
	process.on('SIGTERM', () => doorman.quit(143));

	if (process.platform === 'win32') return doorman.finished;

	const stopTaking = await takeOrders(ordersPath(manifest.name), doorman).catch(error =>
		warn(`"ender server sleep" and "wake" will not reach ${manifest.name} until its next start: ${error.message}`),
	);

	return doorman.finished.finally(() => stopTaking?.());
};

/** Run a server that sleeps while nobody is on. Every wake is a start like the first: read again, and updated when asked. */
const startSleepy = (manifest, properties, flags) =>
	attend(manifest, properties, {
		async startGame(port) {
			const { manifest: current, config } = await targetInstance(manifest.name);

			if (flags.update) await updateBeforeStart(current, config, flags);

			const child = await server.spawnServer(current, {
				...settingsFor(current, config),
				extraArgs: ['--port', String(port)],
			});

			return {
				exited: child.exited,
				stop: () => child.kill('SIGTERM'),
				kill: () => child.kill('SIGKILL'),
				sleepAfter: durationMs(current.sleepAfter ?? manifest.sleepAfter),
			};
		},
	});

/**
 * Start a server instance, from ender server start or ender launch alike: EULA accepted, warned of online-mode, updated
 * when asked, and kept behind the doorman when it is set to sleep.
 */
export const startServer = async (manifest, config, flags) => {
	await server.acceptEula(manifest);
	await server.warnIfUnreachableOffline(manifest);

	if (manifest.sleepAfter) {
		const properties = await server.readProperties(manifest);
		const why = noDoorman(properties);

		if (!why) return startSleepy(manifest, properties, flags);

		warn(`${manifest.name} will not sleep when empty: ${why}`);
	}

	if (flags.update) await updateBeforeStart(manifest, config, flags);

	return server.run(manifest, settingsFor(manifest, config));
};

export const start = async ({ positionals, flags }) => {
	const { manifest, config } = await targetInstance(flags.instance ?? positionals[0]);

	if (manifest.type !== 'server') throw new Error(`${manifest.name} is a client instance`);

	return startServer(manifest, config, flags);
};

/** Holds a stopped server's port and gives everybody the reason it is down, until told to stop. */
export const notice = async ({ positionals, flags }) => {
	const [name, ...words] = flags.instance ? [flags.instance, ...positionals] : positionals;
	const closed = words.join(' ').trim();

	if (closed === '') throw new Error('ender server notice <name> <what to tell players>');

	const { manifest } = await targetInstance(name);

	if (manifest.type !== 'server') throw new Error(`${manifest.name} is a client instance`);

	step(`Telling everybody who asks for ${manifest.name}: ${closed}`);

	return attend(manifest, await server.readProperties(manifest), { closed });
};

export const offline = async ({ positionals, flags }) => {
	const { manifest } = await targetInstance(flags.instance ?? positionals[0]);

	const properties = await server.readProperties(manifest);

	properties['online-mode'] = 'false';

	await server.writeProperties(manifest, properties);

	done(`${manifest.name} now runs with online-mode=false`);
	info('  Anyone who can reach the port can join under any name. Use a whitelist if that matters.');

	return 0;
};

/** Why a server no doorman keeps cannot be put to sleep. */
const whyItCannotSleep = async manifest => {
	const { name, sleepAfter } = manifest;
	const why = noDoorman(await server.readProperties(manifest));

	if (why) return `${name} cannot sleep: ${why}`;

	// Only Linux tells a game started without the doorman from no game at all
	const running = (await stateOf(manifest)) === 'running';

	if (!running && process.platform === 'linux') return `${name} is not running, so there is nothing to put to sleep`;

	const found = `${name} is ${running ? 'running' : 'not running, or is'} without sleeping turned on`;

	if (sleepAfter) return `${found}: sleepAfter is ${sleepAfter}, and takes hold the next time the server starts`;

	return `${found}. "ender set sleepAfter on --instance ${name}" turns it on for its next start`;
};

const whoIsOn = ({ online, joining, names }) => {
	const listed = names.slice(0, online);
	const unnamed = online - listed.length;
	const who = listed.length > 0 && unnamed > 0 ? [...listed, `${unnamed} more`] : listed;

	return [
		...(online > 0 ? [`${plural(online, 'player')} on${who.length > 0 ? ` (${who.join(', ')})` : ''}`] : []),
		...(joining > 0 ? [`${joining} joining`] : []),
	].join(' and ');
};

/** What kept a server from sleeping, for each outcome that is not `asleep`. */
const AWAKE = {
	occupied: (name, outcome) =>
		`${name} has ${whoIsOn(outcome)}, so it stays up. --force puts it to sleep anyway, disconnecting them`,
	unanswered: name =>
		`${name} does not answer who is on, so it stays up. --force puts it to sleep anyway, disconnecting anyone there`,
	starting: (name, { ready }) => `${name} is still starting${ready ? `, ready ${ready}` : ''}; ask again once it is up`,
	woken: (name, { by }) =>
		`${name} stopped, but ${by ? `${by} joined` : 'was told to wake'} meanwhile, so it is starting again`,
	stopped: name => `${name} is being stopped altogether, so it does not sleep`,
	closed: name => `${name} is down, with a notice on its port, so there is nothing to put to sleep`,
};

/** What kept a server from waking, for each outcome that is not `up`. */
const NOT_UP = {
	failed: name => `${name} could not start, and its ender has ended; its log says why`,
	stopped: name => `${name} is being stopped altogether, so it does not wake`,
	closed: name => `${name} is down, with a notice on its port. Stop the notice, then "ender server start ${name}"`,
};

/**
 * Gives the ender keeping a server an order, saying each step, and answers its outcome and whether it had to do
 * anything. `known` are the states an ender too old to take orders still answers by its record.
 */
const order = async (name, record, what, { force, known, steps }) => {
	let acted = false;

	const outcome = await giveOrder(ordersPath(name), what, {
		force,
		progress(progress) {
			acted ||= progress.state !== 'asking';
			step(steps[progress.state](progress));
		},
	}).catch(error => {
		if (known.includes(record.phase)) return { state: record.phase };

		throw new Error(
			`The ender running ${name} takes no orders (${error.code ?? error.message}). If an older ender started it, it will from its next start`,
		);
	});

	return { outcome, acted };
};

/** The server a command names and what its doorman last wrote, `kept` while that doorman runs. */
const keptServer = async ({ positionals, flags }) => {
	const { manifest } = await targetInstance(flags.instance ?? positionals[0]);

	if (manifest.type !== 'server') throw new Error(`${manifest.name} is a client instance`);

	const record = await readRecord(manifest.name);

	return { manifest, name: manifest.name, record, kept: await holderAlive(record) };
};

/** Puts a running server to sleep now, as its doorman would after `sleepAfter`, and waits until it is. */
export const sleep = async ({ positionals, flags }) => {
	const { manifest, name, record, kept } = await keptServer({ positionals, flags });

	if (!kept) throw new Error(await whyItCannotSleep(manifest));

	const { outcome, acted } = await order(name, record, 'sleep', {
		force: flags.force,
		known: ['asleep', 'starting', 'closed'],
		steps: {
			asking: () => `Asking ${name} who is on`,
			stopping: ({ already }) => `${name} is ${already ? 'already ' : ''}stopping, and sleeps once it has saved`,
		},
	});

	if (outcome === undefined) throw new Error(`The ender running ${name} ended before the server was asleep`);

	if (outcome.code !== undefined) {
		warn(`${name} stopped with ${outcome.code}, not cleanly, so its last save may be short; its log says why`);
	}

	if (outcome.state !== 'asleep') throw new Error(AWAKE[outcome.state](name, outcome));

	done(acted ? `${name} is asleep; joining wakes it` : `${name} is already asleep`);

	return 0;
};

/** Wakes a sleeping server without joining it, and waits until players can. */
export const wake = async ({ positionals, flags }) => {
	const { manifest, name, record, kept } = await keptServer({ positionals, flags });

	if (!kept) {
		if ((await stateOf(manifest)) !== 'running') {
			throw new Error(
				`No ender is keeping ${name}, so there is nothing to wake. "ender server start ${name}" starts it`,
			);
		}

		done(`${name} is already up`);

		return 0;
	}

	const { outcome, acted } = await order(name, record, 'wake', {
		known: ['up', 'closed'],
		steps: {
			stopping: () => `${name} is still stopping, and starts again once it has saved`,
			starting: ({ ready }) => `${name} is starting, ready ${ready}`,
		},
	});

	if (outcome === undefined) {
		// A failed start ends the ender, which may go before it has answered
		if (acted) throw new Error(NOT_UP.failed(name));

		throw new Error(
			`The ender running ${name} did not take the order. If an older ender started it, it will from its next start`,
		);
	}

	if (outcome.state !== 'up') throw new Error(NOT_UP[outcome.state](name));

	done(acted ? `${name} is up` : `${name} is already up`);

	return 0;
};

export const status = async ({ positionals, flags }) => {
	const { manifest } = await targetInstance(flags.instance ?? positionals[0]);
	const properties = await server.readProperties(manifest);
	const jar = server.launcherJarPath(manifest);
	const state = await stateOf(manifest);

	if (flags.state) {
		info(state);

		return 0;
	}

	step(manifest.name);

	info(`  state        ${state}`);
	info(`  minecraft    ${manifest.minecraft}`);
	info(`  loader       ${manifest.loader?.type ?? 'vanilla'} ${manifest.loader?.version ?? ''}`);
	info(`  game dir     ${manifest.gameDir}`);
	info(`  launcher jar ${(await Bun.file(jar).exists()) ? 'present' : 'missing (run "ender server provision")'}`);
	info(`  online-mode  ${properties['online-mode'] ?? 'unset'}`);
	info(`  port         ${properties['server-port'] ?? '25565'}`);
	info(`  sleeps       ${manifest.sleepAfter ? `once empty for ${manifest.sleepAfter}` : 'never'}`);
	info(`  mods         ${(await instances.readLock(manifest.name)).mods.length} installed`);

	return 0;
};
