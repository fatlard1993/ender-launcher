import { mkdir, open, readdir, readFile, readlink, rm } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';

import { runningPath } from './paths';

/** A launch refused because the instance is already starting or open; `holder.game` is the game's pid once it runs. */
export class AlreadyRunning extends Error {
	constructor(name, holder) {
		super(
			holder.game
				? `${name} is already open (java ${holder.game}); not starting a second copy`
				: `${name} is already starting (ender ${holder.pid}, ${Math.round((Date.now() - holder.at) / 1000)}s ago); not starting a second copy`,
		);
		this.holder = holder;
	}
}

/** When the kernel started `pid`, from /proc, which tells a reused pid from the one a lock recorded; undefined off Linux. */
export const processStart = async (pid, proc = '/proc') => {
	const stat = await readFile(`${proc}/${pid}/stat`, 'utf8').catch(() => undefined);

	if (!stat) return undefined;

	return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19];
};

const answersSignals = pid => {
	try {
		process.kill(pid, 0);

		return true;
	} catch (error) {
		return error.code === 'EPERM';
	}
};

export const holderAlive = async (holder, proc = '/proc') => {
	if (!Number.isInteger(holder?.pid) || !answersSignals(holder.pid)) return false;
	if (holder.start === undefined) return true;

	return (await processStart(holder.pid, proc)) === holder.start;
};

/** The pid of a java whose working directory is `gameDir` or inside it, as ender starts the game; undefined off Linux. */
export const gameRunningIn = async (gameDir, proc = '/proc') => {
	const root = resolve(gameDir);
	const entries = await readdir(proc).catch(() => []);

	for (const entry of entries) {
		if (!/^\d+$/.test(entry)) continue;

		const comm = await readFile(`${proc}/${entry}/comm`, 'utf8').catch(() => '');

		if (comm.trim() !== 'java') continue;

		const cwd = await readlink(`${proc}/${entry}/cwd`).catch(() => undefined);

		if (cwd && (cwd === root || cwd.startsWith(root + sep))) return Number(entry);
	}

	return undefined;
};

const readHolder = path =>
	readFile(path, 'utf8')
		.then(JSON.parse)
		.catch(() => undefined);

const writeExclusive = async (path, holder) => {
	const handle = await open(path, 'wx');

	try {
		await handle.writeFile(JSON.stringify(holder));
	} finally {
		await handle.close();
	}
};

/**
 * Claims the instance for this process until the answer is called, from before an update to the game's exit, so a
 * second click while the first is still updating does not start another copy. A claim whose process is gone is taken
 * over. Throws AlreadyRunning when the claim is live or a game is already open in `gameDir`.
 */
export const claimLaunch = async (name, gameDir, { proc = '/proc', path = runningPath(name) } = {}) => {
	const mine = { pid: process.pid, start: await processStart(process.pid, proc), at: Date.now() };

	await mkdir(dirname(path), { recursive: true });

	for (let attempt = 0; ; attempt++) {
		try {
			await writeExclusive(path, mine);

			break;
		} catch (error) {
			if (error.code !== 'EEXIST' || attempt > 0) throw error;

			const holder = await readHolder(path);

			if (await holderAlive(holder, proc)) {
				throw new AlreadyRunning(name, { ...holder, game: await gameRunningIn(gameDir, proc) });
			}

			await rm(path, { force: true });
		}
	}

	const release = async () => {
		if ((await readHolder(path))?.pid === process.pid) await rm(path, { force: true });
	};

	const game = await gameRunningIn(gameDir, proc);

	if (game) {
		await release();

		throw new AlreadyRunning(name, { ...mine, game });
	}

	return release;
};

/**
 * The pid a process knows itself by, which is what it names its windows with: inside a sandbox's own pid namespace,
 * not the one the system lists it under.
 */
export const ownPid = async (pid, proc = '/proc') => {
	const status = await readFile(`${proc}/${pid}/status`, 'utf8').catch(() => '');
	const nested = /^NSpid:\s+(.+)$/m.exec(status)?.[1].trim().split(/\s+/);

	return nested ? Number(nested.at(-1)) : pid;
};

/** Brings the game's window to the front where xdotool can; answers whether it did. */
export const raiseWindow = async (pid, { run = Bun.spawn, proc = '/proc' } = {}) => {
	if (process.platform !== 'linux' || !process.env.DISPLAY) return false;

	try {
		const windowPid = await ownPid(pid, proc);
		const child = run(['xdotool', 'search', '--limit', '1', '--pid', String(windowPid), 'windowactivate'], {
			stdout: 'ignore',
			stderr: 'ignore',
		});

		return (await child.exited) === 0;
	} catch {
		return false;
	}
};
