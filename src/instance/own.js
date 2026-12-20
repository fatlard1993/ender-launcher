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

/**
 * How an instance differs from the pack it follows, as its last update read it: the pack's mods dropped, the versions
 * pinned over the pack's, the mods added beside it, and jars in its mods folder ender did not lay down, those moved
 * aside as another copy of a mod it installs counted apart. A jar the pack itself carries is the pack's, not an
 * addition, though no list of the pack's names it.
 */
export const differsFromPack = (manifest, { lock = { mods: [] }, jars = [], displaced = [] } = {}) => {
	const own = ownOf(manifest.pack);
	const carried = new Set(Object.keys(lock.overrides ?? {}));
	const fromPack = new Set([
		...(manifest.pack?.mods ?? []),
		...lock.mods.filter(mod => carried.has(`mods/${mod.filename}`)).map(mod => mod.key),
	]);
	const laid = new Set([
		...lock.mods.map(mod => mod.filename),
		...[...carried].map(path => path.slice('mods/'.length)),
	]);

	return {
		dropped: own.dropped.map(entryKey),
		pinned: Object.entries(own.pinned).map(([key, pin]) => ({ key, version: pin.version, pack: pin.pack ?? null })),
		added: manifest.mods.map(entryKey).filter(key => !fromPack.has(key)),
		loose: jars.filter(file => !laid.has(file)),
		displaced,
	};
};

/**
 * Whether an instance plays its pack as the pack has it. A jar moved to mods-displaced/ is no difference: the game does
 * not load it.
 */
export const playsAsPack = ({ displaced: _displaced, ...played }) =>
	Object.values(played).every(list => list.length === 0);

/** The lines naming how an instance differs from its pack, as ender diff and ender info list them. */
export const differsLines = differs => [
	...differs.dropped.map(key => `dropped ${key}`),
	...differs.pinned.map(pin => `pinned ${pin.key} at ${pin.version}${pin.pack ? `, the pack has ${pin.pack}` : ''}`),
	...differs.added.map(key => `added ${key}, which the pack does not have`),
	...differs.loose.map(file => `${file} in mods/, put there by hand`),
];

/** What is said of the jars moved to mods-displaced/, which the game does not load: how many, not each. */
export const displacedLine = differs =>
	differs.displaced.length === 0
		? undefined
		: `${differs.displaced.length === 1 ? '1 jar sits' : `${differs.displaced.length} jars sit`} in mods-displaced/, copies of mods the pack installs, which the game does not load`;
