/** FUNDING.yml's platform keys, as a reader names each. */
const PLATFORM_NAMES = {
	github: 'GitHub Sponsors',
	patreon: 'Patreon',
	open_collective: 'Open Collective',
	ko_fi: 'Ko-fi',
	liberapay: 'Liberapay',
	buy_me_a_coffee: 'Buy Me a Coffee',
	polar: 'Polar',
	thanks_dev: 'thanks.dev',
	issuehunt: 'IssueHunt',
	tidelift: 'Tidelift',
	community_bridge: 'LFX Crowdfunding',
	lfx_crowdfunding: 'LFX Crowdfunding',
};

/** A funding link as a web address, or undefined for one that is not: such a link leads nowhere a reader can follow. */
const webAddress = url => {
	const parsed = typeof url === 'string' && URL.canParse(url) ? new URL(url) : undefined;

	return parsed && ['http:', 'https:'].includes(parsed.protocol) ? parsed : undefined;
};

/** A link as a reader would call it the same one: no scheme, no www, no trailing slash, any case. */
const sameLink = url =>
	url
		.toLowerCase()
		.replace(/^https?:\/\/(www\.)?/, '')
		.replace(/\/+$/, '');

/** The account a link names, its last path segment: ko-fi.com/someone is someone's. */
const accountOf = url => webAddress(url).pathname.split('/').filter(Boolean).at(-1);

/**
 * How an index entry's author takes support, each named for where it leads: a custom link by its site, which is the
 * author's say, not the index's. A link given twice is listed once, and two accounts on one platform are told apart by
 * the names their links give. A link that is not a web address is left out.
 */
export const supportOf = entry => {
	const seen = new Set();
	const links = (entry.funding ?? [])
		.filter(({ url }) => webAddress(url))
		.filter(({ url }) => !seen.has(sameLink(url)) && seen.add(sameLink(url)))
		.map(({ platform, url }) => ({
			url,
			label: PLATFORM_NAMES[platform] ?? webAddress(url).hostname.replace(/^www\./, ''),
		}));
	const shared = label => links.filter(link => link.label === label).length > 1;

	return links.map(link =>
		shared(link.label) && accountOf(link.url) ? { ...link, label: `${link.label} ${accountOf(link.url)}` } : link,
	);
};

/** Whose a repository is, as its host spells the owner. */
export const ownerName = entry => entry.repo.split('/')[0];
