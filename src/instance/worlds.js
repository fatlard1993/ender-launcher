import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';

import { field, readNbt } from './nbt';

/** What the game says of one world in its level.dat, a gzipped NBT whose root holds a compound `Data`. */
const levelOf = async file => {
	try {
		const data = field(readNbt(Bun.gunzipSync(new Uint8Array(await Bun.file(file).arrayBuffer()))), 'Data') ?? [];
		const lastPlayed = field(data, 'LastPlayed');

		return { name: field(data, 'LevelName'), lastPlayed: lastPlayed === undefined ? undefined : Number(lastPlayed) };
	} catch {
		return {};
	}
};

/**
 * The singleplayer worlds in a game folder, the one played last first: each the `folder` in saves/ that the game opens
 * it by, the `name` it shows, and when it was `lastPlayed`, in milliseconds. A folder without a level.dat is no world.
 */
export const worldsIn = async gameDir => {
	const saves = join(gameDir, 'saves');
	const entries = await readdir(saves, { withFileTypes: true }).catch(() => []);
	const worlds = await Promise.all(
		entries
			.filter(entry => entry.isDirectory())
			.map(async ({ name: folder }) => {
				const file = join(saves, folder, 'level.dat');
				const written = await stat(file).catch(() => undefined);

				if (!written) return undefined;

				const level = await levelOf(file);

				return { folder, name: level.name || folder, lastPlayed: level.lastPlayed ?? written.mtimeMs };
			}),
	);

	return worlds.filter(Boolean).toSorted((a, b) => b.lastPlayed - a.lastPlayed);
};

/**
 * The world a player asked for, by the folder the game opens it by or, when no folder is called that, by the name it
 * shows, if only one world has it. `instance` names whose worlds they are, for what it says when there is none.
 */
export const worldNamed = (worlds, asked, instance) => {
	const byFolder = worlds.find(world => world.folder === asked);

	if (byFolder) return byFolder;

	const byName = worlds.filter(world => world.name === asked);

	if (byName.length === 1) return byName[0];
	if (byName.length > 1) {
		throw new Error(
			`${byName.length} worlds are called "${asked}"; name one by its folder: ${byName.map(world => world.folder).join(', ')}`,
		);
	}

	throw new Error(
		worlds.length === 0
			? `${instance} has no world "${asked}", nor any world yet`
			: `${instance} has no world "${asked}"; its worlds are ${worlds.map(world => world.folder).join(', ')}`,
	);
};
