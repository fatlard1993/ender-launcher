import { lstat, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { delimiter, dirname, join } from 'node:path';

import { version } from '../package.json';
import { profileFor } from './auth';
import { wasKilled } from './crash';
import { addPlayed, readLock } from './instance';
import { launchLogFor, recordLaunch, writeLastGood } from './instance/history';
import { selectJava } from './java';
import { paths } from './paths';
import { plainLog } from './gameLog';
import { TOKEN_LEFT_OUT, redact, redactingStream } from './redact';
import { contain, gameBinds, prepareBinds } from './sandbox';
import { detail, done, fail, info, paint, step, warn } from './out';

/**
 * Flags the JVM treats as instructions rather than settings. An argv array closes shell injection,
 * but the JVM is its own argument interpreter: HotSpot hands -XX:OnError and -XX:OnOutOfMemoryError
 * to a shell, and the agent and bootclasspath flags load code before the game starts. None of these
 * appears in a Mojang or Fabric manifest, so anything carrying one is not a manifest we should run.
 */
const REFUSED = /^(?:@|-javaagent|-agentlib|-agentpath|-Xbootclasspath)|OnError|OnOutOfMemoryError/i;

const vetted = argumentList =>
	argumentList.filter(argument => {
		if (!REFUSED.test(argument)) return true;

		warn(`Refusing JVM argument from remote metadata: ${argument}`);

		return false;
	});

const substitute = (argument, values) =>
	argument.replaceAll(/\$\{(\w+)}/g, (whole, key) => (key in values ? values[key] : whole));

export const buildCommand = async (
	plan,
	instance,
	{ javaPath, username, account, memory, extraJvmArgs = [], manageJava = true, quickPlay = {}, resolution } = {},
) => {
	const java = await selectJava(plan.javaMajor, javaPath, { component: plan.javaComponent, manage: manageJava });
	const profile = await profileFor({ account, username });

	const classpath = [...plan.libraries.map(({ path }) => path), plan.clientJar.path].join(delimiter);

	const values = {
		natives_directory: plan.nativesDirectory,
		library_directory: paths.libraries,
		classpath_separator: delimiter,
		classpath,
		launcher_name: 'ender-launcher',
		launcher_version: version,
		version_name: plan.id,
		version_type: plan.versionType,
		game_directory: instance.gameDir,
		assets_root: paths.assets,
		assets_index_name: plan.assetIndexId,
		auth_player_name: profile.name,
		auth_uuid: profile.uuid,
		auth_access_token: profile.accessToken,
		auth_xuid: profile.xuid,
		clientid: profile.clientId,
		user_type: profile.userType,
		quickPlayMultiplayer: quickPlay.server ?? '',
		quickPlaySingleplayer: quickPlay.world ?? '',
		quickPlayPath: quickPlay.logPath ?? '',
		resolution_width: String(resolution?.width ?? ''),
		resolution_height: String(resolution?.height ?? ''),
	};

	const memoryArgs = [`-Xms${memory.min}M`, `-Xmx${memory.max}M`];

	const loggingArgs = plan.logging ? [substitute(plan.logging.argument, { path: plan.logging.job.path })] : [];

	const command = [
		java.path,
		...vetted(plan.jvmArguments.map(argument => substitute(argument, values))),
		...loggingArgs,
		// After the manifest's arguments, so a remote -Xmx cannot quietly lower the ceiling set here.
		...memoryArgs,
		...extraJvmArgs,
		plan.mainClass,
		...plan.gameArguments.map(argument => substitute(argument, values)),
	];

	return { command, java, profile };
};

export { TOKEN_LEFT_OUT } from './redact';

/** The tokens a launch hands the game, which nothing ender writes or prints may carry. */
const secretsOf = profile => (profile.online && profile.accessToken ? [profile.accessToken] : []);

/** The java command as `--dry-run` prints it: each part quoted where it has a space, and no account's live token. */
export const shownCommand = (command, profile) =>
	redact(command.map(part => (/\s/.test(part) ? JSON.stringify(part) : part)).join(' '), secretsOf(profile));

/**
 * The folders a Java runtime is in: the one its binary is named under, and the one it is in after links, as SDKMAN's
 * `current` and the system's alternatives link it, both of which the sandbox shows the game.
 */
export const javaHomesOf = async javaPath => [
	...new Set([dirname(dirname(javaPath)), dirname(dirname(await realpath(javaPath).catch(() => javaPath)))]),
];

/** What the notice of a game opening says it does once it is up. */
const loadingThen = ({ server, world } = {}) => {
	if (server) return `Minecraft is loading, then joins ${server}`;
	if (world) return `Minecraft is loading, then opens the world ${world}`;

	return 'Minecraft is loading';
};

/** The notice of a game opening, with what its update missed: from a desktop button, no terminal line is seen. */
export const openingNotice = ({ quickPlay, missedUpdate }) =>
	missedUpdate ? `${loadingThen(quickPlay)}. ${missedUpdate}` : loadingThen(quickPlay);

export const launch = async (plan, instance, options) => {
	const built = await buildCommand(plan, instance, options);
	const { java, profile } = built;
	const binds = gameBinds({
		plan,
		instance,
		javaHomes: await javaHomesOf(java.path),
		quickPlayLog: options.quickPlay?.logPath,
	});
	await prepareBinds(binds);

	const contained = await contain({
		name: instance.name,
		command: built.command,
		env: gameEnv(process.env),
		own: instance.env,
		binds,
		gameDir: instance.gameDir,
		...options.sandbox,
	});
	const { command } = contained;

	step(`Launching ${instance.name} as ${profile.name}${profile.online ? '' : ' (offline)'}`);
	(contained.sandboxed ? step : warn)(contained.line);

	detail('java', java.path);
	detail('cwd', instance.gameDir);

	if (options.dryRun) {
		console.log(shownCommand(command, profile));

		return 0;
	}

	const started = Date.now();
	const logPath = await launchLogFor(instance.name, started).catch(error => {
		warn(`This launch's output is not kept for ender crash: ${error.message}`);
	});
	const running = runCopying(command, { cwd: instance.gameDir, env: contained.env }, logPath, {
		secrets: secretsOf(profile),
	});

	await options.notify?.(`Opening ${instance.name}`, openingNotice(options));

	const { code, signal } = await running;

	await addPlayed(instance.name, Date.now() - started).catch(error =>
		warn(`This session was not counted toward ${instance.name}'s play time: ${error.message}`),
	);

	await scrubJvmCrashes(instance.gameDir, started, secretsOf(profile));

	const ending = await endingOf(instance, { code, signal, started, log: logPath });

	await recordLaunch(instance.name, {
		...ending,
		...(options.missedUpdate ? { missedUpdate: options.missedUpdate } : {}),
	}).catch(error =>
		warn(`This launch was not recorded for ender crash: ${error.message}`),
	);

	if (ending.code === 0) {
		await writeLastGood(instance.name, await readLock(instance.name)).catch(error =>
			warn(`${instance.name}'s mods were not noted as working: ${error.message}`),
		);
	}

	await sayHowItEnded(instance, ending, options.notify);

	if (ending.code !== 0 && contained.sandboxed) {
		info(
			paint.dim(
				`  ${instance.name} ran sandboxed; "ender launch ${instance.name} --no-sandbox" runs it once without, to see whether the sandbox is why`,
			),
		);
	}

	return code;
};

/**
 * Runs the game with its output printed where ender prints, and copied into `logPath` as it comes, when given one,
 * with each of `secrets` left out of both and the game's log as plain lines; answers how it ended.
 */
export const runCopying = async (
	command,
	{ cwd, env },
	logPath,
	{ out = process.stdout, err = process.stderr, secrets = [] } = {},
) => {
	const log = logPath ? Bun.file(logPath).writer() : undefined;
	const child = Bun.spawn(command, { cwd, env, stdio: ['inherit', 'pipe', 'pipe'] });
	const copy = async (stream, to, plain) => {
		const redacting = redactingStream(secrets);
		const write = bytes => {
			if (bytes.length === 0) return;

			to.write(bytes);
			log?.write(bytes);
		};
		const pass = bytes =>
			write(plain ? Buffer.from(plain.push(Buffer.from(bytes).toString('latin1')), 'latin1') : bytes);

		for await (const chunk of stream) pass(redacting.push(chunk));

		pass(redacting.end());

		if (plain) write(Buffer.from(plain.end(), 'latin1'));
	};
	const [code] = await Promise.all([child.exited, copy(child.stdout, out, plainLog()), copy(child.stderr, err)]);

	await log?.end();

	return { code, ...(child.signalCode ? { signal: child.signalCode } : {}) };
};

/**
 * What ender's own environment holds that signs in as someone: tokens ender reads, or the gh CLI it asks reads, and
 * the names CurseForge keys go by, and the key ender web hands the ender web it restarts. Every mod the game loads
 * can read the environment it is given.
 */
const INHERITED_SECRETS = new Set([
	'GITHUB_TOKEN',
	'GH_TOKEN',
	'GH_ENTERPRISE_TOKEN',
	'GITHUB_ENTERPRISE_TOKEN',
	'CURSEFORGE_API_KEY',
	'CF_API_KEY',
	'ENDER_WEB_KEY',
]);

/**
 * The environment a game runs with: ender's own without its secrets, then the instance's, which a player set. A
 * sandboxed game is given only the part of this its sandbox passes.
 */
export const gameEnv = (inherited, own = {}) => ({
	...Object.fromEntries(Object.entries(inherited).filter(([name]) => !INHERITED_SECRETS.has(name))),
	...own,
});

/**
 * Leaves `secrets` out of each JVM crash file written into `gameDir` since `since`, in place: the JVM writes the
 * game's whole command line into it, the account's token with it, and players paste these files where they ask for
 * help. Every other byte stays as the JVM wrote it.
 */
export const scrubJvmCrashes = async (gameDir, since, secrets) => {
	if (secrets.length === 0) return;

	for (const path of await jvmCrashesSince(gameDir, since)) {
		try {
			const text = (await readFile(path)).toString('latin1');
			const scrubbed = secrets.reduce((left, secret) => left.replaceAll(secret, TOKEN_LEFT_OUT), text);

			if (scrubbed !== text) await writeFile(path, Buffer.from(scrubbed, 'latin1'));
		} catch (error) {
			warn(`${path} may still hold this account's token, which ender could not take out of it: ${error.message}`);
		}
	}
};

/** The JVM's own crash files, which it writes into the game folder when the game dies below Java. */
const jvmCrashesSince = async (gameDir, since) => {
	const names = (await readdir(gameDir).catch(() => [])).filter(name => /^hs_err_pid\d+\.log$/.test(name));
	const files = await Promise.all(
		names.map(async name => {
			const stats = await lstat(join(gameDir, name));

			return { path: join(gameDir, name), regular: stats.isFile(), at: stats.mtimeMs };
		}),
	);

	return files
		.filter(file => file.regular && file.at >= since)
		.sort((a, b) => b.at - a.at)
		.map(file => file.path);
};

export const jvmCrashSince = async (gameDir, since) => (await jvmCrashesSince(gameDir, since))[0];

/** How a launch ended, as ender crash reads it: its exit, and every file the game or the JVM left about it. */
export const endingOf = async (instance, { code, signal, started, log, ended = Date.now() }) => ({
	started: new Date(started).toISOString(),
	ended: new Date(ended).toISOString(),
	code,
	...(signal ? { signal } : {}),
	...(log ? { log } : {}),
	...(code === 0 ? {} : await leftBehind(instance.gameDir, started)),
});

const leftBehind = async (gameDir, started) => {
	const crashReport = await crashReportSince(gameDir, started);
	const jvmCrash = await jvmCrashSince(gameDir, started);

	return { ...(crashReport ? { crashReport } : {}), ...(jvmCrash ? { jvmCrash } : {}) };
};

/** The crash report the game wrote since `since`, the newest if several; undefined when it wrote none. */
export const crashReportSince = async (gameDir, since) => {
	const directory = join(gameDir, 'crash-reports');
	const linked = (await lstat(directory).catch(() => undefined))?.isSymbolicLink();
	const names = linked ? [] : await readdir(directory).catch(() => []);
	const reports = await Promise.all(
		names.map(async name => {
			const stats = await lstat(join(directory, name));

			return { path: join(directory, name), regular: stats.isFile(), at: stats.mtimeMs };
		}),
	);

	return reports.filter(report => report.regular && report.at >= since).sort((a, b) => b.at - a.at)[0]?.path;
};

const whereToLook = ending => {
	if (ending.crashReport) return `its crash report is ${ending.crashReport}`;
	if (ending.jvmCrash) return `Java itself crashed, below the game; its report is ${ending.jvmCrash}`;

	return `its log is ${ending.log ?? 'logs/latest.log in its game folder'}`;
};

/** The sentence saying how a launch ended, and where to look, as the terminal and the desktop say it. */
export const endedSentence = (name, ending) => {
	if (ending.code === 0) return { title: `${name} closed` };

	const where = whereToLook(ending);

	if (wasKilled(ending)) {
		return {
			title: `${name} was stopped by the system`,
			line: `${name} was killed from outside the game, most often by the system running out of memory; ${where}`,
			where,
		};
	}

	if (ending.crashReport || ending.jvmCrash) {
		return { title: `${name} crashed`, line: `${name} crashed (exit ${ending.code}); ${where}`, where };
	}

	return { title: `${name} closed unexpectedly`, line: `${name} ended with exit ${ending.code}; ${where}`, where };
};

const sayHowItEnded = async (instance, ending, notify) => {
	const said = endedSentence(instance.name, ending);

	if (ending.code === 0) {
		done(said.title);

		return;
	}

	fail(said.line);

	await notify?.(said.title, said.where, { urgency: 'critical' });
};
