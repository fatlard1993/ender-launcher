/** A pack's repository on GitHub, neither part dots alone, which would climb out of the address it is put in. */
export const REPOSITORY = /^(?:gh:|github:)((?!\.+\/)[\w.-]+\/(?!\.+$)[\w.-]+)$/;

/** A gist by `gist:id`, `gist:owner/id`, or any of its links: its page, or a raw file at any revision. */
const GIST =
	/^(?:gist:(?:[\w-]+\/)?|https:\/\/gist\.github(?:usercontent)?\.com\/(?:[\w-]+\/)?)([\da-f]{20,40})(?:[/?#].*)?$/i;

/** A repository's page on GitHub, as a browser's address bar shows it, and nothing below it. */
const REPOSITORY_PAGE = /^https:\/\/github\.com\/((?!\.+\/)[\w.-]+\/(?!\.+\/?$)[\w.-]+)\/?$/;

/** Longer than any gist link or GitHub repository's name, so nothing larger is read at all. */
const LONGEST = 200;

export const gistOf = target => target.match(GIST)?.[1]?.toLowerCase();

/**
 * A pack as one spec, `gist:<id>` or `gh:owner/name`, from any of the ways it is given: a gist's id or link, or a
 * repository's name or page. Undefined for anything else, which neither ender nor the index reads a pack from.
 */
export const packSpecOf = target => {
	if (typeof target !== 'string' || target.length > LONGEST) return undefined;

	const gist = gistOf(target);

	if (gist) return `gist:${gist}`;

	const repository = target.match(REPOSITORY)?.[1] ?? target.match(REPOSITORY_PAGE)?.[1];

	return repository ? `gh:${repository}` : undefined;
};

/** The index's page that tells someone new what ender is and how to install a pack with it. */
export const INVITE_PAGE = 'https://fatlard1993.github.io/ender-index/join';

/** The link that invites someone to a pack: its spec, which only ever holds `\w.:/-`, readable in the address. */
export const inviteLink = target => {
	const spec = packSpecOf(target);

	if (spec === undefined) throw new Error(`${target} is not a gist or a GitHub repository`);

	return `${INVITE_PAGE}?pack=${spec}`;
};
