import { describe, expect, test } from 'bun:test';

import { INVITE_PAGE, inviteLink, packSpecOf } from '../src/packSpec';

const id = 'aa5e1f0c9b2d4e6f8a1b3c5d7e9f0a2b';

describe('a pack named for an invite', () => {
	test('is a gist by its id, however it was given', () => {
		for (const given of [
			`gist:${id}`,
			`gist:fatlard1993/${id}`,
			`gist:${id.toUpperCase()}`,
			`https://gist.github.com/fatlard1993/${id}`,
			`https://gist.github.com/${id}`,
			`https://gist.githubusercontent.com/fatlard1993/${id}/raw/0123abcd/ender.pack.json`,
		]) {
			expect(packSpecOf(given)).toBe(`gist:${id}`);
		}
	});

	test('is a GitHub repository by owner/name, from gh:, github: or its page', () => {
		for (const given of [
			'gh:family/pack',
			'github:family/pack',
			'https://github.com/family/pack',
			'https://github.com/family/pack/',
		]) {
			expect(packSpecOf(given)).toBe('gh:family/pack');
		}

		expect(packSpecOf('gh:me/.github')).toBe('gh:me/.github');
		expect(packSpecOf('gh:Some-One/my_pack.v2')).toBe('gh:Some-One/my_pack.v2');
	});

	test('is nothing else: no script, no path, no other site, no part of a repository', () => {
		for (const given of [
			'javascript:alert(1)',
			`javascript:gist:${id}`,
			'data:text/html,<script>alert(1)</script>',
			'gh:../x',
			'gh:a/..',
			'gh:./a',
			'gh:a/.',
			'gh:a/b/c',
			'gh:a',
			'gh:a/b c',
			'gh:a/b\nc',
			'gh:a/b?x=1',
			'/etc/passwd',
			'./ender.pack.json',
			'..%2F..%2Fetc',
			'https://github.com/a/b/tree/main',
			'https://github.com/a/../b',
			'https://github.com.evil.example/a/b',
			'https://evil.example/github.com/a/b',
			'http://github.com/a/b',
			'https://example.invalid/pack.mrpack',
			`http://gist.github.com/me/${id}`,
			`https://gist.github.com.evil.example/me/${id}`,
			'gist:not-hex-at-all-xxxxxxxxxxxxxxxx',
			'gist:abc',
			` gist:${id}`,
			`gh:${'a'.repeat(200)}/${'b'.repeat(200)}`,
			'',
			undefined,
			42,
		]) {
			expect(packSpecOf(given)).toBeUndefined();
		}
	});
});

test('an invite is the index page for the pack, its spec readable in the address', () => {
	expect(inviteLink(`https://gist.github.com/fatlard1993/${id}`)).toBe(`${INVITE_PAGE}?pack=gist:${id}`);
	expect(inviteLink('gh:family/pack')).toBe('https://fatlard1993.github.io/ender-index/join?pack=gh:family/pack');
	expect(() => inviteLink('javascript:alert(1)')).toThrow('javascript:alert(1) is not a gist or a GitHub repository');
});
