import { mkdir, rename } from 'node:fs/promises';
import { dirname } from 'node:path';

import { doormanPath } from '../paths';
import { gameRunningIn, holderAlive } from '../running';

export const readRecord = name =>
	Bun.file(doormanPath(name))
		.json()
		.catch(() => ({}));

let writing = Promise.resolve();

/** Writes go one after another, each whole, so a reader never finds half of one or an older one put back. */
export const writeRecord = (name, record) => {
	const path = doormanPath(name);
	const content = `${JSON.stringify(record)}\n`;

	const written = writing.then(async () => {
		await mkdir(dirname(path), { recursive: true });
		await Bun.write(`${path}.new`, content);
		await rename(`${path}.new`, path);
	});

	writing = written.catch(() => {});

	return written;
};

/**
 * A server's state in a word: what its doorman says while there is one, else `running` for a game without one, which
 * says nothing about how far along it is, or `stopped`.
 */
export const stateOf = async ({ name, gameDir }) => {
	const record = await readRecord(name);

	if (await holderAlive(record)) return record.phase;

	return (await gameRunningIn(gameDir)) ? 'running' : 'stopped';
};
