import { HOSTS } from './mods/rank';

export const SCHEME = 'ender';

/** Where each kind of page keeps what it shows: a mod's repository, or a pack's, which may also be a gist or on Modrinth. */
export const LINK_HOSTS = Object.freeze({
	mod: Object.keys(HOSTS),
	pack: [...Object.keys(HOSTS), 'gist', 'modrinth'],
});

/** One part of a repository's name as the index spells it: no path step, nothing a page's address would encode. */
const SEGMENT = /^(?!\.{1,2}$)[\w.-]{1,100}$/;

/** Longer than any page of the index's address, so nothing larger is read at all. */
const LONGEST = 400;

/** A link ender will not open, naming what about it is wrong. */
export class EnderLinkError extends Error {}

const refuse = (link, why) => {
	throw new EnderLinkError(`${link.length > 80 ? `${link.slice(0, 80)}...` : link} is not a link ender opens: ${why}`);
};

/** How many parts a repository's name may have on a host: a GitLab owner can be a group nested in another. */
const partsAllowed = (kind, host) => (kind === 'mod' && host === 'gitlab' ? [2, 4] : [2, 2]);

/**
 * The mod or pack an ender:// link asks to be shown, and the route of its page in ender web, as the index's own pages
 * spell it. A link only asks for a page: what it names is installed only when the player presses Install there.
 */
export const parseEnderLink = link => {
	if (typeof link !== 'string' || link === '') refuse(String(link ?? ''), 'it is empty');
	if (link.length > LONGEST) refuse(link, `it is longer than ${LONGEST} characters`);
	if (!link.toLowerCase().startsWith(`${SCHEME}://`)) refuse(link, `it does not start with ${SCHEME}://`);

	const rest = link.slice(SCHEME.length + 3).replace(/\/$/, '');

	if (/[?#]/.test(rest)) refuse(link, 'it carries a query or a fragment, which no ender link has');
	if (rest.includes('%')) refuse(link, 'it has an encoded character, which no name in the index needs');

	const [kind, host, ...parts] = rest.split('/');

	if (!Object.hasOwn(LINK_HOSTS, kind)) {
		refuse(link, `it asks for "${kind}", where ender opens only ${Object.keys(LINK_HOSTS).join(' or ')}`);
	}
	if (!LINK_HOSTS[kind].includes(host)) {
		refuse(link, `a ${kind} is on ${LINK_HOSTS[kind].join(', ')}, not "${host ?? ''}"`);
	}

	const [fewest, most] = partsAllowed(kind, host);

	if (parts.length < fewest || parts.length > most) {
		refuse(
			link,
			fewest === most
				? `a ${kind} on ${host} is named by owner/name`
				: `a ${kind} on ${host} is named by owner/name, with at most ${most - 1} groups as its owner`,
		);
	}

	const bad = parts.find(part => !SEGMENT.test(part));

	if (bad !== undefined) refuse(link, `"${bad}" is not a name the index has: letters, digits, ".", "-" and "_" only`);

	const repo = parts.join('/');
	const owner = parts.slice(0, -1).join('/');
	const name = parts.at(-1);

	return {
		kind,
		host,
		repo,
		route: `/${kind}/${host}/${kind === 'mod' ? encodeURIComponent(owner) : owner}/${name}`,
	};
};

/** The link that asks ender to show a mod's or a pack's page. */
export const enderLink = (kind, { host = 'github', repo }) => `${SCHEME}://${kind}/${host}/${repo}`;
