import { join } from 'node:path';

import { fileIndexIssue, suggestionAnswer } from '../indexIssues';
import * as instances from '../instance';
import { readMods } from '../mods/metadata';
import { listing as indexListing } from '../mods/catalog';
import { done, fail, info, paint, warn } from '../out';
import { hoursOf } from '../played';
import {
	ASK_AT,
	SHORT,
	affiliation,
	askToSuggest,
	holdsNewPair,
	markReached,
	picked,
	ranked,
	suggestable,
} from '../suggest';
import { targetInstance } from './context';

/** The index's listing, for ranking the mods to suggest; none, said, when it cannot be read, and the lock's order kept. */
const listingFor = config => () =>
	indexListing({ index: config.index }).catch(error => {
		warn(
			`The mods to suggest are in the instance's order, not ranked: the index's listing could not be read (${error.message})`,
		);

		return [];
	});

/**
 * The mods of an instance a player can suggest, read from its lock and each jar's own metadata and ranked by what the
 * index's listing knows of them, and how to tell whether two of them are already affiliated.
 */
export const suggestableIn = async (manifest, listing = async () => []) => {
	const lock = await instances.readLock(manifest.name);
	const modsDir = instances.modsDir(manifest);
	const read = new Map(
		await Promise.all(
			(lock.mods ?? []).map(async entry => [
				entry.filename,
				await readMods(join(modsDir, entry.filename)).catch(() => []),
			]),
		),
	);
	const modsOf = entry => read.get(entry.filename);
	const list = suggestable(lock, modsOf);

	return { list: list.length < 2 ? list : ranked(list, await listing()), affiliated: affiliation(modsOf) };
};

/** After a play mark, the offer to suggest an instance's mods: made at each mark of ASK_AT, once. Answers whether it was made. */
export const offerSuggesting = async (manifest, config, hours, notify, { listing = listingFor(config) } = {}) => {
	if (!ASK_AT.includes(hours)) return false;

	const state = await instances.readSuggesting(manifest.name);

	if (state.asked.includes(hours)) return false;

	const { list } = await suggestableIn(manifest, listing);

	if (list.length < 2) return false;

	info(`${askToSuggest(manifest.name, hours)} ender suggest -i ${manifest.name}`);
	await notify?.(`Suggest ${manifest.name}'s mods?`, 'Help other players find mods that go well together.');
	await instances.writeSuggesting(manifest.name, { ...state, asked: [...state.asked, hours] });

	return true;
};

/**
 * ender suggest [mod...]: lists an instance's mods a player can suggest go well together, or, naming two or more of
 * them, tells the index so in a public issue as the player's GitHub account.
 */
export const suggest = async ({ positionals, flags }, { file = fileIndexIssue, listing } = {}) => {
	const { config, manifest } = await targetInstance(flags.instance);
	const played = await instances.readPlayed(manifest.name);
	const mark = markReached(played);
	const state = await instances.readSuggesting(manifest.name);
	const asking = ASK_AT.includes(mark);
	const answer = async () => {
		if (asking && !state.answered.includes(mark))
			await instances.writeSuggesting(manifest.name, { ...state, answered: [...state.answered, mark] });
	};

	if (flags.dismiss) {
		await answer();

		if (flags.json)
			info(
				JSON.stringify({ instance: manifest.name, mark: mark ?? null, ask: false, dismissed: asking }, undefined, '\t'),
			);
		else if (asking) done(`ender will not ask about ${manifest.name}'s mods again at ${mark} hours`);
		else
			info(
				`ender is not asking about ${manifest.name}'s mods at ${hoursOf(played)} hours played, so there is nothing to dismiss; it asks at ${ASK_AT.join(' and ')} hours`,
			);

		return 0;
	}

	const { list, affiliated } = await suggestableIn(manifest, listing ?? listingFor(config));

	if (positionals.length === 0) {
		if (flags.json) {
			info(
				JSON.stringify(
					{
						instance: manifest.name,
						hours: hoursOf(played),
						mark: mark ?? null,
						ask: asking && !state.answered.includes(mark),
						short: SHORT,
						mods: list.map(entry => entry.key),
					},
					undefined,
					'\t',
				),
			);

			return 0;
		}

		if (flags.names) {
			for (const entry of list) info(entry.key);

			return 0;
		}

		if (list.length < 2) {
			info(
				`${manifest.name} has no two mods to suggest together: the rest are libraries, already declared to go together, or not in the index`,
			);

			return 0;
		}

		const shown = flags.all ? list : list.slice(0, SHORT);

		info(mark ? askToSuggest(manifest.name, mark) : `The mods of ${manifest.name} you could suggest go well together:`);

		for (const [index, entry] of shown.entries()) info(`  ${paint.dim(String(index + 1).padStart(2))} ${entry.key}`);

		if (shown.length < list.length)
			info(
				paint.dim(
					`  and ${list.length - shown.length} more, which pair with more already: ender suggest -i ${manifest.name} --all`,
				),
			);

		info(paint.dim(`Name two or more, by number or name: ender suggest -i ${manifest.name} 1 3`));

		return 0;
	}

	const { entries, unknown } = picked(list, positionals);

	if (unknown.length > 0) {
		fail(
			`${unknown.join(', ')} ${unknown.length === 1 ? 'is' : 'are'} not among the mods of ${manifest.name} to suggest: "ender suggest -i ${manifest.name}" lists them`,
		);

		return 2;
	}

	if (entries.length < 2) {
		fail('Name at least two mods that go well together');

		return 2;
	}

	if (!holdsNewPair(entries, affiliated)) {
		fail(
			`${entries.map(entry => entry.key).join(' and ')} are already affiliated, by what they declare: suggest mods that are not`,
		);

		return 2;
	}

	const said = suggestionAnswer({ mods: entries, hours: mark ?? 0 });
	const filed = await file('suggest', said);

	await answer();

	if (flags.json) {
		info(JSON.stringify({ answer: said, filed }, undefined, '\t'));

		return 0;
	}

	done(
		filed.before
			? `You suggested these together before: ${filed.url}`
			: `Suggested to the index, as your GitHub account, in a public issue: ${filed.url}`,
	);

	for (const entry of entries) info(paint.dim(`  ${entry.key}`));

	return 0;
};
