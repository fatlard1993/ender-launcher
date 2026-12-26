import { readdir } from 'node:fs/promises';
import { join } from 'node:path';

import { offlineUuid } from '../auth/offline';

/** What the game itself takes for a name: printable, no spaces, sixteen at most. */
const NAME = /^[!-~]{1,16}$/;

/** Where the game keeps each player, now and before 26.1 moved it. */
const PLAYER_FOLDERS = ['players/data', 'playerdata'];

const listed = (gameDir, file) =>
	Bun.file(join(gameDir, file))
		.json()
		.then(entries => (Array.isArray(entries) ? entries : []))
		.catch(() => []);

const names = (entries, name) => entries.some(entry => entry.name?.toLowerCase() === name.toLowerCase());

const current = entry => {
	const until = Date.parse(entry.expires);

	return Number.isNaN(until) || until > Date.now();
};

export const isBannedAddress = async (gameDir, ...addresses) =>
	(await listed(gameDir, 'banned-ips.json')).some(entry => addresses.includes(entry.ip) && current(entry));

/**
 * What a name at the door may do while the server sleeps: 'wake' it, or not, being 'banned' or a 'stranger'. A
 * whitelist in force decides alone, its operators beside it. Without one it is whoever has joined before; `open`
 * says the answer rests on no name in particular, since anybody could give another.
 */
export const mayWake = async ({ gameDir, properties, wokenBy = 'known' }, { name, uuid }) => {
	if (!NAME.test(name)) return { answer: 'stranger' };
	if (names((await listed(gameDir, 'banned-players.json')).filter(current), name)) return { answer: 'banned' };

	const [whitelist, ops] = await Promise.all([listed(gameDir, 'whitelist.json'), listed(gameDir, 'ops.json')]);
	const vouched = names(whitelist, name) || names(ops, name);

	if (vouched) return { answer: 'wake' };
	if (properties['white-list'] === 'true') return { answer: 'stranger' };
	if (wokenBy === 'anyone') return { answer: 'wake', open: true };

	const seen = await listed(gameDir, 'usercache.json');

	if (names(seen, name)) return { answer: 'wake' };

	const world = join(gameDir, properties['level-name'] || 'world');
	const joined = (await Promise.all(PLAYER_FOLDERS.map(folder => readdir(join(world, folder)).catch(() => [])))).flat();
	const own = properties['online-mode'] === 'false' ? offlineUuid(name) : uuid;

	if (own && joined.includes(`${own}.dat`)) return { answer: 'wake' };

	const nobodyYet = whitelist.length + ops.length + seen.length + joined.length === 0;

	return nobodyYet ? { answer: 'wake', open: true } : { answer: 'stranger' };
};
