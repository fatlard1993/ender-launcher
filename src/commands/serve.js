import { openDoorman } from '../doorman';
import { readRecord, stateOf, writeRecord } from '../doorman/record';
import { durationMs } from '../doorman/settings';
import * as instances from '../instance';
import { done, info, step, warn } from '../out';
import { processStart } from '../running';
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

	return doorman.finished;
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
