import { readdir } from 'node:fs/promises';
import { join } from 'node:path';

import { readMods } from './metadata';
import { satisfies } from './range';

/** The mod id a loader answers to in a jar's requirements. */
const LOADER_IDS = { fabric: 'fabricloader', quilt: 'quilt_loader' };

/** Every range the jars in a mods folder narrow the loader to. A jar that cannot be read asks nothing. */
export const loaderRanges = async (modsDir, loaderId, { read = readMods } = {}) => {
	const files = (await readdir(modsDir).catch(() => [])).filter(file => file.endsWith('.jar'));
	const ranges = [];

	for (const file of files) {
		const mods = await read(join(modsDir, file)).catch(() => []);

		for (const mod of mods) {
			const range = mod.dependsVersions?.[loaderId];

			if (range) ranges.push({ file, range });
		}
	}

	return ranges;
};

/**
 * The loader version to move an instance to so its mods can start: the oldest stable release every jar accepts, or
 * failing that the oldest of any. Undefined when the pinned version already suits them all, when nothing is pinned
 * (the newest is taken anyway), or when no published version would do, which the loader then says itself. The oldest,
 * because it is the smallest move from what the instance was told to run.
 */
export const loaderTheModsNeed = (pinned, ranges, published) => {
	if (!pinned || ranges.every(({ range }) => satisfies(pinned, range) !== false)) return undefined;

	const suits = version => ranges.every(({ range }) => satisfies(version, range) !== false);
	const oldestFirst = [...published].reverse();
	const pick =
		oldestFirst.find(({ loader }) => loader.stable && suits(loader.version)) ??
		oldestFirst.find(({ loader }) => suits(loader.version));

	return pick?.loader.version;
};

export const loaderIdFor = type => LOADER_IDS[type];
