import { entryKey } from '../mods';

/**
 * A player's own changes over the pack an instance follows: the pack's mods they dropped, each kept whole so adding
 * it back needs no fetch, and the versions they pinned over the pack's, each beside the version the pack names.
 */
export const ownOf = pack => ({ dropped: pack?.own?.dropped ?? [], pinned: pack?.own?.pinned ?? {} });

const isEmpty = own => own.dropped.length === 0 && Object.keys(own.pinned).length === 0;

/** The pack state with `own` as its player's changes, left out once there are none. */
export const withOwn = (pack, own) => {
	const { own: _own, ...rest } = pack;

	return isEmpty(own) ? rest : { ...rest, own };
};

/**
 * The pack's mods as this player plays them, and their changes brought up to the pack: a change to a mod the pack no
 * longer names is let go, as there is nothing left to change, and a pin learns the version the pack names now.
 */
export const playedAs = (entries, own) => {
	const named = new Map(entries.map(entry => [entryKey(entry), entry]));
	const dropped = own.dropped.filter(entry => named.has(entryKey(entry)));
	const gone = new Set(dropped.map(entryKey));
	const pinned = Object.fromEntries(
		Object.entries(own.pinned)
			.filter(([key]) => named.has(key))
			.map(([key, pin]) => [key, { ...pin, pack: named.get(key).version ?? null }]),
	);
	const played = entries
		.filter(entry => !gone.has(entryKey(entry)))
		.map(entry => (pinned[entryKey(entry)] ? { ...entry, version: pinned[entryKey(entry)].version } : entry));
	const letGo = [
		...own.dropped.filter(entry => !named.has(entryKey(entry))).map(entryKey),
		...Object.keys(own.pinned).filter(key => !named.has(key)),
	];

	return { played, own: { dropped: dropped.map(entry => named.get(entryKey(entry))), pinned }, letGo };
};

/** The lines naming a player's changes over their pack, as ender info lists them. */
export const ownLines = own => [
	...own.dropped.map(entry => `dropped ${entryKey(entry)}`),
	...Object.entries(own.pinned).map(
		([key, pin]) => `pinned ${key} at ${pin.version}${pin.pack ? `, the pack has ${pin.pack}` : ''}`,
	),
];
