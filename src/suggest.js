import { THANK_AT, hoursOf } from './played';

/** The hosts the index lists mods from, as a lock entry's key names them: only a mod listed there can be suggested. */
const LISTED = /^(github|codeberg|gitlab):/;

/** Who keeps a mod, by its key: the owner or group its repository is under on its host. */
const ownerOf = entry => entry.key.slice(0, entry.key.lastIndexOf('/'));

const idsOf = mods => new Set(mods.flatMap(mod => [mod.id, ...(mod.provides ?? [])]).filter(Boolean));

/**
 * Whether two lock entries are already affiliated, so a player's word adds nothing: kept by the same owner, who can
 * declare the pairing, or declared to go together through a `suggests`, `recommends` or optional dependency either way
 * round. `modsOf` answers the mods a lock entry's jar holds, as readMods reads them.
 */
export const affiliation = modsOf => (a, b) => {
	const declared = (one, other) => {
		const suggested = new Set((modsOf(one) ?? []).flatMap(mod => mod.suggests ?? []));

		return [...idsOf(modsOf(other) ?? [])].some(id => suggested.has(id));
	};

	return ownerOf(a) === ownerOf(b) || declared(a, b) || declared(b, a);
};

/** Whether some two of `entries` are not yet affiliated, which is what a suggestion of them tells the index. */
export const holdsNewPair = (entries, affiliated) =>
	entries.some((one, index) => entries.slice(index + 1).some(other => !affiliated(one, other)));

/**
 * The mods of an instance a player can suggest go well together, in the lock's order: those they asked for, listed by
 * the index, that no other mod in the instance needs (a library is there for another mod, not chosen beside it), and
 * that are not yet affiliated with at least one other such mod.
 */
export const suggestable = (lock, modsOf) => {
	const entries = lock?.mods ?? [];
	const needed = new Set(entries.flatMap(entry => (modsOf(entry) ?? []).flatMap(mod => mod.depends ?? [])));
	const chosen = entries.filter(
		entry =>
			entry.requested && LISTED.test(entry.key ?? '') && ![...idsOf(modsOf(entry) ?? [])].some(id => needed.has(id)),
	);
	const affiliated = affiliation(modsOf);

	return chosen.filter(one => chosen.some(other => other !== one && !affiliated(one, other)));
};

/** What ender asks a player at a play mark, in the terminal and on the instance's card alike. */
export const askToSuggest = (name, hours) =>
	`You've played ${hours} hours on ${name} now. Some of the mods you play with aren't officially affiliated: would you like to help other players by suggesting any of these that really complement each other?`;

/** The highest play mark an instance has reached, in hours; undefined before the first. */
export const markReached = ms => THANK_AT.findLast(hours => hoursOf(ms) >= hours);

/**
 * The entries of `list` a player named: by their number in it, counted from 1, or by the key, the repository or its
 * name alone. Answers the picked entries, and each name that matched none.
 */
export const picked = (list, names) => {
	const found = names.map(name => {
		const number = /^\d+$/.test(name) ? list[Number(name) - 1] : undefined;
		const lower = name.toLowerCase();

		return [
			name,
			number ??
				list.find(entry => {
					const key = entry.key.toLowerCase();
					const repo = key.slice(key.indexOf(':') + 1);

					return [key, repo, repo.split('/').at(-1)].includes(lower);
				}),
		];
	});

	return {
		entries: [...new Set(found.map(([, entry]) => entry).filter(Boolean))],
		unknown: found.filter(([, entry]) => !entry).map(([name]) => name),
	};
};
