import { readdir, stat } from 'node:fs/promises';
import { delimiter, join } from 'node:path';

import { version } from '../package.json';
import { profileFor } from './auth';
import { wasKilled } from './crash';
import { addPlayed, readLock } from './instance';
import { launchLogFor, recordLaunch, writeLastGood } from './instance/history';
import { selectJava } from './java';
import { paths } from './paths';
import { detail, done, fail, step, warn } from './out';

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

/** The token a printed command carries in place of a Microsoft account's, which signs in as its player to anyone holding it. */
export const TOKEN_LEFT_OUT = 'access-token-left-out';

/** The java command as `--dry-run` prints it: each part quoted where it has a space, and no account's live token. */
export const shownCommand = (command, profile) =>
	command
		.map(part => (profile.online && profile.accessToken ? part.replaceAll(profile.accessToken, TOKEN_LEFT_OUT) : part))
		.map(part => (/\s/.test(part) ? JSON.stringify(part) : part))
		.join(' ');

export const launch = async (plan, instance, options) => {
	const { command, java, profile } = await buildCommand(plan, instance, options);

	step(`Launching ${instance.name} as ${profile.name}${profile.online ? '' : ' (offline)'}`);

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
	const running = runCopying(command, { cwd: instance.gameDir, env: { ...process.env, ...instance.env } }, logPath);

	await options.notify?.(
		`Opening ${instance.name}`,
		options.quickPlay?.server ? `Minecraft is loading, then joins ${options.quickPlay.server}` : 'Minecraft is loading',
	);

	const { code, signal } = await running;

	await addPlayed(instance.name, Date.now() - started).catch(error =>
		warn(`This session was not counted toward ${instance.name}'s play time: ${error.message}`),
	);

	const ending = await endingOf(instance, { code, signal, started, log: logPath });

	await recordLaunch(instance.name, ending).catch(error =>
		warn(`This launch was not recorded for ender crash: ${error.message}`),
	);

	if (ending.code === 0) {
		await writeLastGood(instance.name, await readLock(instance.name)).catch(error =>
			warn(`${instance.name}'s mods were not noted as working: ${error.message}`),
		);
	}

	await sayHowItEnded(instance, ending, options.notify);

	return code;
};

/**
 * Runs the game with its output printed where ender prints, and copied into `logPath` as it comes, when given one;
 * answers how it ended.
 */
export const runCopying = async (
	command,
	{ cwd, env },
	logPath,
	{ out = process.stdout, err = process.stderr } = {},
) => {
	const log = logPath ? Bun.file(logPath).writer() : undefined;
	const child = Bun.spawn(command, {
		cwd,
		env,
		stdio: ['inherit', log ? 'pipe' : 'inherit', log ? 'pipe' : 'inherit'],
	});
	const copy = async (stream, to) => {
		for await (const chunk of stream) {
			to.write(chunk);
			log.write(chunk);
		}
	};
	const [code] = await Promise.all([child.exited, ...(log ? [copy(child.stdout, out), copy(child.stderr, err)] : [])]);

	await log?.end();

	return { code, ...(child.signalCode ? { signal: child.signalCode } : {}) };
};

/** The JVM's own crash files, which it writes into the game folder when the game dies below Java. */
export const jvmCrashSince = async (gameDir, since) => {
	const names = (await readdir(gameDir).catch(() => [])).filter(name => /^hs_err_pid\d+\.log$/.test(name));
	const files = await Promise.all(
		names.map(async name => ({ path: join(gameDir, name), at: (await stat(join(gameDir, name))).mtimeMs })),
	);

	return files.filter(file => file.at >= since).sort((a, b) => b.at - a.at)[0]?.path;
};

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
	const names = await readdir(directory).catch(() => []);
	const reports = await Promise.all(
		names.map(async name => ({ path: join(directory, name), at: (await stat(join(directory, name))).mtimeMs })),
	);

	return reports.filter(report => report.at >= since).sort((a, b) => b.at - a.at)[0]?.path;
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
