import { mkdir } from 'node:fs/promises';

import { accounts, profileFor } from '../auth';
import { DEFAULT_PLAYER } from '../auth/adopt';
import * as instances from '../instance';
import { installPlan } from '../install';
import { launch } from '../launch';
import { resolvePlan } from '../meta/resolve';
import { worldNamed, worldsIn } from '../instance/worlds';
import { gameBinds, MAC_UNTRIED, sandboxHere, sandboxSettingFor } from '../sandbox';
import { desktopNotifier } from '../notify';
import { done, fail, info, paint, step, warn } from '../out';
import { markPassed } from '../played';
import { AlreadyRunning, claimLaunch, raiseWindow } from '../running';
import { relaunch, UPGRADED, upgradeBeforeLaunch } from '../selfUpdate';
import { sayWhyItCrashed } from './crash';
import { offerSuggesting } from './suggest';
import { settingsFor, targetInstance } from './context';
import { thankTheMakers, updateBeforeStart } from './mods';
import { provisionServer, startServer } from './serve';

const planFor = async (manifest, side, features) =>
	resolvePlan({
		minecraft: manifest.minecraft,
		loader: manifest.loader,
		side,
		features,
		donors: await instances.defaultDonors(),
	});

/**
 * What the game should do once it is up, expressed the way the version manifest gates it.
 *
 * Joining a server straight from the command line is a feature the manifest describes and then
 * hides behind a rule, so asking for it means turning the rule on and supplying the value it
 * names. Without both, the arguments are dropped and the game opens at the title screen.
 */
export const intentOf = (manifest, flags) => {
	const asked = flags.server;
	const world = flags.world;
	const server = asked ?? (world === undefined ? manifest.server : undefined);
	const width = flags.width ?? manifest.window?.width;
	const height = flags.height ?? manifest.window?.height;
	const resolution = width && height ? { width, height } : undefined;

	if (asked && world) throw new Error('Pick one: --server joins a server, --world opens a save.');

	return {
		quickPlay: { server, world, logPath: flags.quickPlayLog },
		resolution,
		features: {
			has_quick_plays_support: Boolean(flags.quickPlayLog),
			is_quick_play_multiplayer: Boolean(server),
			is_quick_play_singleplayer: Boolean(world),
			has_custom_resolution: Boolean(resolution),
			is_demo_user: Boolean(flags.demo),
		},
	};
};

export const install = async ({ positionals, flags }) => {
	const { manifest } = await targetInstance(flags.instance ?? positionals[0]);

	if (manifest.type === 'server') {
		await provisionServer(manifest);

		done(`${manifest.name} is provisioned`);

		return 0;
	}

	const plan = await planFor(manifest, 'client');

	await mkdir(manifest.gameDir, { recursive: true });
	await installPlan(plan, { assets: flags.assets !== false, donors: await instances.defaultDonors() });

	done(`${manifest.name} is ready`);

	return 0;
};

export const play = async ({ positionals, flags }) => {
	const { manifest, config } = await targetInstance(flags.instance ?? positionals[0]);

	if (config.upgradeOnLaunch && !flags.dryRun && !process.env[UPGRADED] && (await upgradeBeforeLaunch())) {
		return relaunch();
	}

	if (manifest.type === 'server') return startServer(manifest, config, flags);

	const settings = settingsFor(manifest, config);

	if (flags.world !== undefined) {
		flags = { ...flags, world: worldNamed(await worldsIn(manifest.gameDir), flags.world, manifest.name).folder };
	}

	if ((await accounts.readAccounts()).active === undefined && !settings.account) {
		warn(
			`Launching as "${DEFAULT_PLAYER}". Choose a name with "ender account add --offline <name>", or sign in with "ender account add".`,
		);
	}

	if (flags.dryRun) return startClient(manifest, config, settings, flags);

	const notify = desktopNotifier();
	let release;

	try {
		release = await claimLaunch(manifest.name, manifest.gameDir);
	} catch (error) {
		if (!(error instanceof AlreadyRunning)) throw error;

		return refuseSecondCopy(manifest.name, error, notify);
	}

	try {
		await notify(
			`Starting ${manifest.name}`,
			flags.update ? 'Updating mods first; the game opens when they are ready' : 'The game opens in a moment',
			{ sticky: true },
		);

		return await startClient(manifest, config, settings, flags, notify);
	} catch (error) {
		await notify(`${manifest.name} could not start`, error.message, { urgency: 'critical' });

		throw error;
	} finally {
		await release();
	}
};

const refuseSecondCopy = async (name, error, notify) => {
	const { game } = error.holder;
	const raised = game !== undefined && (await raiseWindow(game));

	fail(error.message);

	if (game === undefined) await notify(`${name} is already starting`, 'Its window opens when it is ready');
	else await notify(`${name} is already open`, raised ? 'Brought its window to the front' : 'Look for its window');

	return 1;
};

const startClient = async (manifest, config, settings, flags, notify) => {
	const missedUpdate = flags.update ? await updateBeforeStart(manifest, config, flags) : undefined;

	const intent = intentOf(manifest, flags);
	const plan = await planFor(manifest, 'client', intent.features);

	await mkdir(manifest.gameDir, { recursive: true });

	if (flags.install !== false) {
		await installPlan(plan, { assets: flags.assets !== false, donors: await instances.defaultDonors() });
	}

	if (intent.quickPlay.server) step(`Joining ${intent.quickPlay.server} on launch`);
	if (intent.quickPlay.world) step(`Opening the world ${intent.quickPlay.world} on launch`);

	const before = await instances.readPlayed(manifest.name).catch(() => undefined);
	const code = await launch(plan, manifest, {
		...settings,
		quickPlay: intent.quickPlay,
		resolution: intent.resolution,
		extraJvmArgs: [...(manifest.jvmArgs ?? [])],
		manageJava: config.manageJava !== false,
		sandbox: sandboxSettingFor(manifest, config, { flag: flags.sandbox }),
		dryRun: flags.dryRun,
		missedUpdate,
		notify,
	});
	if (code !== 0 && !flags.dryRun) {
		await sayWhyItCrashed(manifest, config).catch(error =>
			warn(`ender could not read why it crashed: ${error.message}`),
		);
	}

	const mark = before === undefined ? undefined : markPassed(before, await instances.readPlayed(manifest.name));

	if (mark) {
		await thankTheMakers(manifest, config, mark, notify);
		await offerSuggesting(manifest, config, mark, notify).catch(error =>
			warn(`ender could not read which of ${manifest.name}'s mods to offer for suggesting: ${error.message}`),
		);
	}

	return code;
};

/** What the launcher would run, and where every piece of it came from. */
export const explain = async ({ positionals, flags }) => {
	const { manifest, config } = await targetInstance(flags.instance ?? positionals[0]);
	const plan = await planFor(manifest, manifest.type === 'server' ? 'server' : 'client');
	const settings = settingsFor(manifest, config);

	step(`${manifest.name}`);

	info(`  minecraft   ${plan.id} ${paint.dim('(piston-meta.mojang.com)')}`);
	info(
		`  loader      ${plan.loader ? `${plan.loader.type} ${plan.loader.version} ${paint.dim(`(${plan.loader.source})`)}` : 'vanilla'}`,
	);
	info(`  main class  ${plan.mainClass}`);
	info(`  java        needs ${plan.javaMajor}`);
	info(`  libraries   ${plan.libraries.length}`);
	info(`  asset index ${plan.assetIndexId}`);
	info(`  natives     ${plan.nativesDirectory}`);
	info(`  game dir    ${manifest.gameDir}`);
	const profile = await profileFor({ account: settings.account }).catch(() => undefined);

	info(
		`  user        ${profile?.name ?? settings.account ?? DEFAULT_PLAYER} ${paint.dim(profile?.online ? '(signed in)' : '(offline)')}`,
	);

	if (manifest.type !== 'server') await explainSandbox(manifest, config, plan);

	return 0;
};

/** The sandbox a launch would get, and what it gives the game, as `ender explain` shows it. */
const explainSandbox = async (manifest, config, plan) => {
	const { setting, by } = sandboxSettingFor(manifest, config);
	const here = await sandboxHere();
	const binds = gameBinds({ plan, instance: manifest });

	if (setting === 'off') {
		info(`  sandbox     none ${paint.dim(`(turned off ${by})`)}`);

		return;
	}

	if (here.unavailable || (here.kind === 'sandbox-exec' && setting !== 'on')) {
		info(`  sandbox     none ${paint.dim(`(${here.unavailable ?? MAC_UNTRIED}; ${setting} ${by})`)}`);

		return;
	}

	info(`  sandbox     ${here.kind} ${paint.dim(`(${setting} ${by})`)}`);

	for (const path of binds.writable) info(`    writes    ${path}`);
	for (const path of binds.readOnly) info(`    reads     ${path}`);

	info(`    reads     the Java it launches with, and the system's own folders, display and sound`);
	info(`    hidden    the rest of your home folder, and every other process`);
};
