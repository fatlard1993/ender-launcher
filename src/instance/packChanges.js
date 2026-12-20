/** Imports nothing of Node's: the index's pages import it, to say what a pack version changed as ender says it. */

/**
 * What a version of a pack changed from the version before it: the mods it added and dropped, each by the name the pack
 * gives it, and those whose pinned version moved, each from and to, with undefined for no pin.
 */
export const changesBetween = (older, newer) => {
	const before = new Map(older);
	const after = new Map(newer);

	return {
		added: [...after.keys()].filter(key => !before.has(key)),
		dropped: [...before.keys()].filter(key => !after.has(key)),
		changed: [...after]
			.filter(([key, version]) => before.has(key) && before.get(key) !== version)
			.map(([key, to]) => ({ key, from: before.get(key), to })),
	};
};

/** A few names of a list, and how many more. */
const someOf = (names, most = 4) =>
	names.length > most ? `${names.slice(0, most).join(', ')} and ${names.length - most} more` : names.join(', ');

/** What a version changed from the one before it, in a line: what it added, dropped and moved, or that it kept its mods. */
export const changesLine = ({ added, dropped, changed }) => {
	const parts = [
		added.length > 0 && `adds ${someOf(added)}`,
		dropped.length > 0 && `drops ${someOf(dropped)}`,
		...changed.map(({ key, from, to }) => {
			if (from === undefined) return `pins ${key} at ${to}`;
			if (to === undefined) return `unpins ${key}`;

			return `moves ${key} from ${from} to ${to}`;
		}),
	].filter(Boolean);

	return parts.length > 0 ? parts.join('; ') : 'the same mods as the version before';
};
