import { API, authorized, refused, signedInAs } from './githubAccount';
import { THANK_AT } from './played';

export const INDEX_REPOSITORY = 'fatlard1993/ender-index';

/**
 * The issues ender files on the index for a player, each as its issue form would: the form's title, its labels, and
 * the heading its one field answers under. GitHub drops the labels of an issue opened through its API by anyone who
 * cannot triage the repository, so the index's workflows know these by title as well. One `repeatable` is asked again
 * once the index has answered and closed it: a List a mod issue for a mod it lists reads its new release.
 */
export const INDEX_ISSUES = {
	fund: { title: "I would pay this mod's author", labels: ['interest', 'fund'], heading: 'Mod' },
	release: { title: 'I want a built release of this mod', labels: ['interest', 'release'], heading: 'Mod' },
	pack: { title: 'List a pack', labels: ['pack'], heading: 'Pack' },
	mod: { title: 'List a mod', labels: ['mod'], heading: 'Mod', repeatable: true },
	crash: { title: 'My game crashed with this mod', labels: ['crash'] },
	suggest: { title: 'These mods go well together', labels: ['suggest'] },
};

const HOST_SITES = { gh: 'github.com', cb: 'codeberg.org', gl: 'gitlab.com' };

const SEGMENT = /^[\w-][\w.-]*$/;

/**
 * The link the index's List a mod form takes for a repository named as ender names one, `gh:owner/repo`, `cb:` or
 * `gl:` (a GitLab group nested), or bare `owner/repo` on GitHub, or already as its link on one of those hosts.
 * Undefined for anything else.
 */
export const modLink = named => {
	const text = named.trim().replace(/(\.git|\/)$/, '');
	const linked = text.match(/^https:\/\/(github\.com|codeberg\.org|gitlab\.com)\/(.+)$/i);
	const prefixed = text.match(/^(gh|cb|gl):(.+)$/i);
	let [site, path] = ['github.com', text];

	if (linked) [site, path] = [linked[1].toLowerCase(), linked[2]];
	else if (prefixed) [site, path] = [HOST_SITES[prefixed[1].toLowerCase()], prefixed[2]];

	const parts = path.split('/');
	const fits = site === 'gitlab.com' ? parts.length >= 2 : parts.length === 2;

	return fits && parts.every(part => SEGMENT.test(part)) ? `https://${site}/${parts.join('/')}` : undefined;
};

/** The body an issue form writes: its one field's answer under its heading, or each of several under its own. */
export const issueBody = (kind, answer) =>
	typeof answer === 'string'
		? `### ${INDEX_ISSUES[kind].heading}\n\n${answer}\n`
		: Object.entries(answer)
				.map(([heading, text]) => `### ${heading}\n\n${text}\n`)
				.join('\n');

/**
 * The rules ender crash matches where the fault is in the blamed mod's own code or build, not in how the instance was
 * put together: only these are told to the index, so a missing dependency, a jar for another loader, the same mod
 * twice or the wrong Java never counts against a mod.
 */
export const MOD_FAULTS = new Set([
	'mod-crashed',
	'mixin',
	'missing-code',
	'in-the-stack',
	'mixin-config',
	'dangling-entrypoint',
]);

/**
 * What a crash report tells the index: the rule ender crash matched, the mods it blamed that ender installed, each by
 * its key and build, and the game it ran on. Nothing else: no log, no path, no other mod. Undefined when it blamed none.
 */
export const crashAnswer = ({ finding, minecraft, loader, ender }) => {
	const mods = finding.mods.filter(mod => mod.key && mod.version);

	if (mods.length === 0) return undefined;

	return {
		Rule: finding.rule,
		Mods: mods.map(mod => `${mod.key} ${mod.version}`).join('\n'),
		Game: [`Minecraft ${minecraft}`, loader?.type && `${loader.type} ${loader.version ?? ''}`.trim(), `ender ${ender}`]
			.filter(Boolean)
			.join(', '),
	};
};

/** A crash report read back from its issue's body: its rule, its mods by key and build, and its game; undefined when it is not one. */
export const crashOf = body => {
	const section = heading => body?.match(new RegExp(`### ${heading}\\s*\\n([\\s\\S]*?)(?=\\n### |$)`))?.[1].trim();
	const rule = section('Rule');
	const mods = (section('Mods') ?? '')
		.split('\n')
		.map(line => line.trim().match(/^([a-z]+:[^\s]+)\s+(\S+)$/))
		.filter(Boolean)
		.map(([, key, version]) => ({ key, version }));

	if (!rule || !/^[a-z-]+$/.test(rule) || mods.length === 0) return undefined;

	return { rule, mods, game: section('Game') ?? '' };
};

/** The issue this account opened before with the same title and answer, or undefined; a repeatable one only while open. */
const openedBefore = async (kind, answer, { fetcher, configured }) => {
	const login = await signedInAs({ fetcher, configured });
	const response = await fetcher(
		`${API}/repos/${INDEX_REPOSITORY}/issues?creator=${encodeURIComponent(login)}&state=all&per_page=100`,
		{ headers: await authorized(configured) },
	);

	if (!response.ok) return refused(response, 'list the issues it opened on the index', 'read issues');

	const body = issueBody(kind, answer).trim();
	const { title, repeatable } = INDEX_ISSUES[kind];

	return (await response.json()).find(
		issue => issue.title === title && issue.body?.trim() === body && (!repeatable || issue.state === 'open'),
	);
};

/**
 * File one of the index's issues as the account ender signs in with, unless it filed the same one before; answers its
 * number and link, and whether it was filed before.
 */
export const fileIndexIssue = async (kind, answer, { fetcher = fetch, configured } = {}) => {
	const before = await openedBefore(kind, answer, { fetcher, configured });

	if (before) return { number: before.number, url: before.html_url, before: true };

	const { title, labels } = INDEX_ISSUES[kind];
	const response = await fetcher(`${API}/repos/${INDEX_REPOSITORY}/issues`, {
		method: 'POST',
		headers: { ...(await authorized(configured)), 'content-type': 'application/json' },
		body: JSON.stringify({ title, labels, body: issueBody(kind, answer) }),
	});

	if (!response.ok) return refused(response, `open "${title}" on the index`, 'open issues');

	const { number, html_url: url } = await response.json();

	return { number, url };
};

/**
 * What a suggestion tells the index: the mods a player picked, each by its key alone, and the most hours of play the
 * instance holding them had reached, as one of THANK_AT. Nothing else: no instance, no other mod, no build.
 */
export const suggestionAnswer = ({ mods, hours }) => ({
	Mods: mods.map(mod => mod.key).join('\n'),
	Hours: String(hours),
});

/**
 * A suggestion read back from its issue's body: its mods by key, two or more, and its hours, a mark of play or none;
 * undefined when it is not one.
 */
export const suggestionOf = body => {
	const section = heading => body?.match(new RegExp(`### ${heading}\\s*\\n([\\s\\S]*?)(?=\\n### |$)`))?.[1].trim();
	const lines = (section('Mods') ?? '').split('\n').map(line => line.trim());
	const mods = [...new Set(lines.filter(line => /^(github|codeberg|gitlab):[^\s]+$/.test(line)))];
	const hours = Number(section('Hours'));

	if (mods.length < 2 || mods.length !== lines.filter(Boolean).length || !(hours === 0 || THANK_AT.includes(hours)))
		return undefined;

	return { mods, hours };
};
