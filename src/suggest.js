import { THANK_AT, hoursOf } from './played';

/** The hosts the index lists mods from, as a lock entry's key names them: only a mod listed there can be suggested. */
const LISTED = /^(github|codeberg|gitlab):/;

/** Who keeps a mod, by its key: the owner or group its repository is under on its host. */
const ownerOf = key => key.slice(0, key.lastIndexOf('/')).toLowerCase();

const idsOf = mods => new Set(mods.flatMap(mod => [mod.id, ...(mod.provides ?? [])]).filter(Boolean));

/**
 * Whether two lock entries are already affiliated, so a player's word adds nothing: declared to go together through a
 * `suggests`, `recommends` or optional dependency either way round. `modsOf` answers the mods a lock entry's jar holds,
 * as readMods reads them.
 */
export const affiliation = modsOf => (a, b) => {
	const declared = (one, other) => {
		const suggested = new Set((modsOf(one) ?? []).flatMap(mod => mod.suggests ?? []));

		return [...idsOf(modsOf(other) ?? [])].some(id => suggested.has(id));
	};

	return declared(a, b) || declared(b, a);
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

/** The marks of play, in hours, at which ender asks a player to suggest an instance's mods: once each. */
export const ASK_AT = [50, 100];

/** How many of the mods to suggest a player is shown at first, the rest a flag or a press away. */
export const SHORT = 12;

const keyOf = listed => `${listed.host ?? 'github'}:${listed.repo}`.toLowerCase();

/** Each of `values` by its rank among them, smallest first, ties sharing the mean of their ranks. */
const ranks = values => {
	const order = [...values.keys()].toSorted((a, b) => values[a] - values[b]);
	const ranked = [];

	for (let at = 0; at < order.length;) {
		let end = at;

		while (end + 1 < order.length && values[order[end + 1]] === values[order[at]]) ++end;
		for (let tie = at; tie <= end; ++tie) ranked[order[tie]] = (at + end) / 2;

		at = end + 1;
	}

	return ranked;
};

/**
 * The mods to suggest in the order a player's word helps most: first those the index can least tell go with anything,
 * last those that already go with everything. Ranked on each of four counts and ordered by the sum of the ranks, ties
 * kept in the lock's order: how many other mods of the list share its owner, how many relations the index already holds
 * for it (the mods it suggests or needs, that suggest it, and that need it), its stars, and how many packs install it.
 */
export const ranked = (list, listing = []) => {
	const keys = list.map(entry => entry.key.toLowerCase());
	const at = new Map(keys.map((key, index) => [key, index]));
	const relations = keys.map(() => 0);
	const stars = keys.map(() => 0);
	const packs = keys.map(() => 0);

	for (const listed of listing) {
		const declared = [...(listed.suggests ?? []), ...(listed.needs ?? [])].map(key => key.toLowerCase());
		const own = at.get(keyOf(listed));

		if (own !== undefined) {
			relations[own] += declared.length + (listed.usedBy ?? 0);
			stars[own] = listed.stars ?? 0;
			packs[own] = listed.packs ?? 0;
		}

		for (const key of listed.suggests ?? []) {
			const other = at.get(key.toLowerCase());

			if (other !== undefined && other !== own) ++relations[other];
		}
	}

	const owners = keys.map(ownerOf);
	const sharing = owners.map(owner => owners.filter(other => other === owner).length - 1);
	const scores = [sharing, relations, stars, packs].map(ranks);
	const score = index => scores.reduce((sum, ranking) => sum + ranking[index], 0);

	return [...list.keys()].toSorted((a, b) => score(a) - score(b) || a - b).map(index => list[index]);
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
