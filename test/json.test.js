import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'bun:test';

import { writeJson } from '../src/json';

test('writes to one file at once in turn, each through a temporary file of its own, leaving the last whole and none behind', async () => {
	const directory = await mkdtemp(join(tmpdir(), 'ender-json-'));
	const path = join(directory, 'kept.json');

	try {
		await Promise.all(Array.from({ length: 20 }, (_, at) => writeJson(path, { at })));

		expect((await Bun.file(path).json()).at).toBe(19);
		expect(await readdir(directory)).toEqual(['kept.json']);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

test('a write whose rename fails leaves no copy of what it was writing beside the file', async () => {
	const folder = await mkdtemp(join(tmpdir(), 'ender-json-'));

	try {
		// A folder where the file goes refuses the rename.
		await mkdir(join(folder, 'accounts.json', 'in-the-way'), { recursive: true });

		await expect(writeJson(join(folder, 'accounts.json'), { token: 'secret' }, { mode: 0o600 })).rejects.toThrow();
		expect((await readdir(folder)).filter(name => name.endsWith('.tmp'))).toEqual([]);
	} finally {
		await rm(folder, { recursive: true, force: true });
	}
});
