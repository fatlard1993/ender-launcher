import { join } from 'node:path';

import { fileIndexIssue, suggestionAnswer } from '../indexIssues';
import * as instances from '../instance';
import { readMods } from '../mods/metadata';
import { done, fail, info, paint } from '../out';
import { THANK_AT, hoursOf } from '../played';
import { affiliation, holdsNewPair, markReached, picked, suggestable } from '../suggest';
import { targetInstance } from './context';

/**
 * The mods of an instance a player can suggest, read from its lock and each jar's own metadata, and how to tell whether
 * two of them are already affiliated.
 */
export const suggestableIn = async manifest => {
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

	return { list: suggestable(lock, modsOf), affiliated: affiliation(modsOf) };
};

const ask = (name, hours) =>
	`You've played ${hours} hours on ${name} now. Some of the mods you play with aren't officially affiliated: would you like to help other players by suggesting any of these that really complement each other?`;

/**
 * After a play mark, the offer to suggest an instance's mods: made once, and again at later marks only to a player who
 * took it up, so a player who never does is not asked at every mark. Answers whether it was made.
 */
export const offerSuggesting = async (manifest, hours, notify, { list } = {}) => {
	const state = await instances.readSuggesting(manifest.name);

	if (state.asked && !state.suggested) return false;

	const mods = list ?? (await suggestableIn(manifest)).list;

	if (mods.length < 2) return false;

	info(`${ask(manifest.name, hours)} ender suggest -i ${manifest.name}`);
	await notify?.(`Suggest ${manifest.name}'s mods?`, 'Help other players find mods that go well together.');
	await instances.writeSuggesting(manifest.name, { ...state, asked: true });

	return true;
};

/**
 * ender suggest [mod...]: lists an instance's mods a player can suggest go well together, or, naming two or more of
 * them, tells the index so in a public issue as the player's GitHub account.
 */
export const suggest = async ({ positionals, flags }, { file = fileIndexIssue } = {}) => {
	const { manifest } = await targetInstance(flags.instance);
	const { list, affiliated } = await suggestableIn(manifest);
	const played = await instances.readPlayed(manifest.name);
	const hours = markReached(played);

	if (positionals.length === 0) {
		if (flags.json) {
			info(
				JSON.stringify(
					{ instance: manifest.name, hours: hoursOf(played), mark: hours ?? null, mods: list.map(entry => entry.key) },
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

		info(hours ? ask(manifest.name, hours) : `The mods of ${manifest.name} you could suggest go well together:`);

		for (const [index, entry] of list.entries()) info(`  ${paint.dim(String(index + 1).padStart(2))} ${entry.key}`);

		info(paint.dim(`Name two or more, by number or name: ender suggest -i ${manifest.name} 1 3`));

		return 0;
	}

	if (!hours) {
		fail(
			`Play ${manifest.name} for ${THANK_AT[0]} hours before suggesting its mods: it has ${hoursOf(played)}, and a suggestion counts for the hours behind it`,
		);

		return 1;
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
			`${entries.map(entry => entry.key).join(' and ')} are already affiliated, by one author or by what they declare: suggest mods that are not`,
		);

		return 2;
	}

	const answer = suggestionAnswer({ mods: entries, hours });
	const filed = await file('suggest', answer);

	await instances.writeSuggesting(manifest.name, {
		...(await instances.readSuggesting(manifest.name)),
		suggested: true,
	});

	if (flags.json) {
		info(JSON.stringify({ answer, filed }, undefined, '\t'));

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
