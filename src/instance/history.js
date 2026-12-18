import { appendFile, mkdir, readdir, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { readJson, writeJson } from '../json';
import { historyPath, lastGoodPath, launchLogsDir, launchesPath } from '../paths';

/** Launch logs kept per instance, newest first; the record of each launch outlives its log. */
export const LOGS_KEPT = 10;

/** Launch records kept per instance. */
export const LAUNCHES_KEPT = 100;

const versionsOf = lock => new Map((lock?.mods ?? []).map(entry => [entry.key, entry.version ?? entry.filename]));

/** What became of an instance's mods between two locks: by each entry's key, with the version each held. */
export const lockChanges = (before, after) => {
	const was = versionsOf(before);
	const now = versionsOf(after);

	return {
		added: [...now].filter(([key]) => !was.has(key)).map(([key, version]) => ({ key, version })),
		removed: [...was].filter(([key]) => !now.has(key)).map(([key, version]) => ({ key, version })),
		changed: [...now]
			.filter(([key, version]) => was.has(key) && was.get(key) !== version)
			.map(([key, to]) => ({ key, from: was.get(key), to })),
	};
};

export const isEmpty = changes => changes.added.length + changes.removed.length + changes.changed.length === 0;

const readLines = async path => {
	const text = await Bun.file(path)
		.text()
		.catch(() => '');

	return text
		.split('\n')
		.filter(Boolean)
		.flatMap(line => {
			try {
				return [JSON.parse(line)];
			} catch {
				return [];
			}
		});
};

const appendLine = async (path, value) => {
	await mkdir(dirname(path), { recursive: true });
	await appendFile(path, `${JSON.stringify(value)}\n`);
};

/** Every sync that changed an instance's mods, oldest first. */
export const readHistory = name => readLines(historyPath(name));

/**
 * Notes what a sync changed in an instance's mods, and by what cause, with the game version it `moved` between if it
 * did; a sync that changed neither is not noted.
 */
export const recordSync = async (name, before, after, { cause = 'sync', at = new Date(), pack, moved } = {}) => {
	const changes = lockChanges(before, after);

	if (isEmpty(changes) && !moved) return undefined;

	const entry = { at: at.toISOString(), cause, ...(pack ? { pack } : {}), ...(moved ? { moved } : {}), ...changes };

	await appendLine(historyPath(name), entry);

	return entry;
};

/** Every launch ender made of an instance and how it ended, oldest first. */
export const readLaunches = name => readLines(launchesPath(name));

export const recordLaunch = async (name, record) => {
	const kept = (await readLaunches(name)).slice(-(LAUNCHES_KEPT - 1));

	await mkdir(dirname(launchesPath(name)), { recursive: true });
	await Bun.write(launchesPath(name), [...kept, record].map(line => `${JSON.stringify(line)}\n`).join(''));
};

/** Where a launch's output is copied, the oldest logs past LOGS_KEPT taken away to make room. */
export const launchLogFor = async (name, started) => {
	const directory = launchLogsDir(name);

	await mkdir(directory, { recursive: true });

	const logs = (await readdir(directory)).filter(file => file.endsWith('.log')).sort();

	for (const old of logs.slice(0, Math.max(0, logs.length - (LOGS_KEPT - 1)))) await rm(join(directory, old));

	return join(directory, `${new Date(started).toISOString().replaceAll(':', '-')}.log`);
};

/** The mods an instance had when its game last closed on its own, to say what changed before a crash. */
/** The lock of the newest launch that closed on its own; undefined for an instance none has. */
export const readLastGood = async name => (await readJson(lastGoodPath(name), null)) ?? undefined;

export const writeLastGood = (name, lock, at = new Date()) =>
	writeJson(lastGoodPath(name), {
		at: at.toISOString(),
		mods: (lock?.mods ?? []).map(({ key, version, filename }) => ({ key, version, filename })),
	});
