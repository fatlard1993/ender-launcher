import { describe, expect, test } from 'bun:test';

import { hasStarred } from '../src/stars';

describe('whether the account has starred a repository', () => {
	const answering = status => async url => {
		expect(url).toBe('https://api.github.com/user/starred/fatlard1993/ender-launcher');

		return new Response(null, { status });
	};

	test('is yes on 204, no on 404, and not known on anything else', async () => {
		const ask = status => hasStarred('fatlard1993/ender-launcher', { fetcher: answering(status), configured: 'token' });

		expect(await ask(204)).toBe(true);
		expect(await ask(404)).toBe(false);
		expect(await ask(500)).toBeUndefined();
	});
});
