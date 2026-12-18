import { lstat, readlink } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';

const missing = error => {
	if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return undefined;

	throw error;
};

/**
 * Throws unless `path` is inside `gameDir` and neither it nor a folder between the two is a link. The game writes its
 * own folder, sandboxed or not, so a mod can leave a link there for ender, which runs with no sandbox, to write through
 * to a file outside it; ender writes nothing through one.
 */
export const refuseLinks = async (gameDir, path) => {
	const below = relative(gameDir, path);

	if (below === '' || below === '..' || below.startsWith(`..${sep}`) || isAbsolute(below)) {
		throw new Error(`ender did not write ${path}, which is not inside the game folder ${gameDir}`);
	}

	let at = gameDir;

	for (const part of below.split(sep)) {
		at = join(at, part);

		const stats = await lstat(at).catch(missing);

		if (stats === undefined) return;
		if (stats.isSymbolicLink()) {
			throw new Error(
				`ender did not write ${path}: ${at} is a link, to ${await readlink(at)}, and ender writes nothing through a link in a game folder, where a mod could have made one to reach outside it. Remove the link and run it again`,
			);
		}
	}
};
