import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export const readJson = async (path, fallback) => {
	const file = Bun.file(path);

	if (!(await file.exists())) {
		if (fallback === undefined) throw new Error(`No such file: ${path}`);

		return structuredClone(fallback);
	}

	return await file.json();
};

/** A file's mode when it holds a secret: its owner reads and writes it, and nobody else on the machine can. */
export const OWNER_ONLY = 0o600;

let writes = 0;

/** Each file's writes in this process, one after another: Windows refuses a rename onto a file another is renaming onto. */
const writing = new Map();

/**
 * Write via a temp file and rename, so an interrupted write cannot leave a half-parsed manifest behind. Two writes to
 * one file at once, as concurrent resolutions make, wait their turn, each through a temp file of its own. `mode` is
 * the file's from its first byte, so one holding a secret is never readable by others, not even before the rename.
 */
export const writeText = (path, text, { mode } = {}) => {
	const write = async () => {
		await mkdir(dirname(path), { recursive: true });

		const temporary = `${path}.${process.pid}.${(writes += 1)}.tmp`;

		await writeFile(temporary, text, mode === undefined ? undefined : { mode });
		await rename(temporary, path).catch(async error => {
			await rm(temporary, { force: true });

			throw error;
		});
	};
	const turn = (writing.get(path) ?? Promise.resolve()).then(write, write);
	const settled = turn.then(
		() => undefined,
		() => undefined,
	);

	writing.set(path, settled);
	settled.then(() => writing.get(path) === settled && writing.delete(path));

	return turn;
};

export const writeJson = (path, value, options) =>
	writeText(path, `${JSON.stringify(value, undefined, '\t')}\n`, options);
