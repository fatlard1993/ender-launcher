import { join } from 'node:path';

import { refuseLinks } from '../gameFolder';
import { TAG, field, readNbt, tagged, writeNbt } from './nbt';

/**
 * The servers a servers.dat lists, as { name, address }, in its order. The game keeps its multiplayer list there as NBT,
 * a root compound holding a list `servers` of compounds, each a `name` and an `ip` among whatever else it keeps. A
 * server joined by quick play, as `ender launch --server` joins one, is kept there too, `hidden`, off the list shown.
 */
export const serversIn = bytes =>
	(field(readNbt(bytes), 'servers')?.items ?? [])
		.filter(server => !field(server, 'hidden'))
		.map(server => ({
			name: field(server, 'name') ?? '',
			address: field(server, 'ip') ?? '',
		}));

/** The servers in a game folder's multiplayer list, none when it has no list yet. */
export const listedServers = async gameDir => {
	const file = Bun.file(join(gameDir, 'servers.dat'));

	return (await file.exists()) ? serversIn(new Uint8Array(await file.arrayBuffer())) : [];
};

/** A server address as the game compares it: without case or a default port. */
const sameAddress = (a, b) =>
	a
		.trim()
		.toLowerCase()
		.replace(/:25565$/, '') ===
	b
		.trim()
		.toLowerCase()
		.replace(/:25565$/, '');

/**
 * The game's multiplayer list with a pack's servers in it: each the pack names that is not listed yet is added at the
 * end, and each it added before and no longer names is taken off. A player's own servers, and their order, are never
 * touched. Answers what was added and removed.
 */
export const placeServers = async (gameDir, wanted, { before = [] } = {}) => {
	if (wanted.length === 0 && before.length === 0) return { added: [], removed: [] };

	await refuseLinks(gameDir, join(gameDir, 'servers.dat'));

	const file = Bun.file(join(gameDir, 'servers.dat'));
	const root = (await file.exists()) ? readNbt(new Uint8Array(await file.arrayBuffer())) : [];
	const listed = root.find(([key]) => key === 'servers')?.[1]?.value ?? { inner: TAG.compound, items: [] };
	const dropped = before.filter(address => !wanted.some(server => sameAddress(server.address, address)));
	const items = listed.items.filter(
		server => !dropped.some(address => sameAddress(field(server, 'ip') ?? '', address)),
	);
	const added = wanted.filter(server => !items.some(item => sameAddress(field(item, 'ip') ?? '', server.address)));

	if (added.length === 0 && items.length === listed.items.length) return { added: [], removed: [] };

	items.push(
		...added.map(server => [
			['name', tagged(TAG.string, server.name)],
			['ip', tagged(TAG.string, server.address)],
		]),
	);

	const list = ['servers', tagged(TAG.list, { inner: TAG.compound, items })];
	const at = root.findIndex(([key]) => key === 'servers');

	await Bun.write(file, writeNbt(at === -1 ? [...root, list] : root.with(at, list)));

	return {
		added,
		removed: dropped.filter(address => listed.items.some(server => sameAddress(field(server, 'ip') ?? '', address))),
	};
};

/** What a pack's `servers` say, checked: each a name and an address, or the problem with it. */
export const serversOf = (pack, problems) => {
	if (pack?.servers === undefined) return [];
	if (!Array.isArray(pack.servers)) {
		problems.push('"servers" is not a list');

		return [];
	}

	return pack.servers.flatMap((server, at) => {
		const name = typeof server?.name === 'string' ? server.name.trim() : '';
		const address = typeof server?.address === 'string' ? server.address.trim() : '';

		if (name === '' || !/^[\w.-]+(:\d{1,5})?$/.test(address)) {
			problems.push(`servers[${at}] is not { "name", "address" } with an address like play.example.com:25565`);

			return [];
		}

		return [{ name, address }];
	});
};
