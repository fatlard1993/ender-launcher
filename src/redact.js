/** What ender writes or prints in place of a token, which signs in as its owner to anyone who reads it. */
export const TOKEN_LEFT_OUT = 'access-token-left-out';

/**
 * Tokens by their shape, for text ender did not make and holds no token of its own to look for: Minecraft's and
 * Xbox's are JWTs, Microsoft's refresh tokens start M.C or M.R, and GitHub's start ghp_, gho_ and the like.
 */
const SHAPES = [
	/\beyJ[\w-]{8,}\.eyJ[\w-]{8,}\.[\w-]+/g,
	/\bM\.[A-Z]\d+_\w+\.[\w.!*$-]{20,}/g,
	/\b(?:gh[pousr]_\w{30,}|github_pat_\w{20,})/g,
	/(?<=--accessToken[\s=]+)(?!0\b)[^\s"]+/g,
];

/** A known secret shorter than this is not looked for: an offline player's token is 0, which signs in as no one. */
const SHORTEST = 8;

const known = secrets => secrets.filter(secret => typeof secret === 'string' && secret.length >= SHORTEST);

/** `text` with each of `secrets` and anything shaped like a token left out. */
export const redact = (text, secrets = []) => {
	let out = String(text);

	for (const secret of known(secrets)) out = out.replaceAll(secret, TOKEN_LEFT_OUT);
	for (const shape of SHAPES) out = out.replaceAll(shape, TOKEN_LEFT_OUT);

	return out;
};

/** How much of the end of `text` could be where one of `secrets` begins, to be held until what follows it comes. */
const unfinished = (text, secrets) => {
	let longest = 0;

	for (const secret of secrets) {
		for (let at = Math.max(0, text.length - secret.length + 1); at < text.length; ++at) {
			if (text.length - at > longest && secret.startsWith(text.slice(at))) {
				longest = text.length - at;

				break;
			}
		}
	}

	return longest;
};

/**
 * Leaves `secrets` out of a stream of bytes that arrives in chunks, however the chunks split them: each chunk is
 * answered with every whole secret left out, holding back only an end that could be the start of one, and `end`
 * answers what was held. Bytes are read one to a character, so output in any encoding comes out as it went in.
 */
export const redactingStream = secrets => {
	const looked = known(secrets);
	let held = '';

	return {
		push: chunk => {
			let text = held + Buffer.from(chunk).toString('latin1');

			for (const secret of looked) text = text.replaceAll(secret, TOKEN_LEFT_OUT);

			const keep = unfinished(text, looked);

			held = text.slice(text.length - keep);

			return Buffer.from(text.slice(0, text.length - keep), 'latin1');
		},
		end: () => {
			const rest = Buffer.from(held, 'latin1');

			held = '';

			return rest;
		},
	};
};
