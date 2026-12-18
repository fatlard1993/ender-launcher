import { describe, expect, test } from 'bun:test';

import { EnderLinkError, enderLink, parseEnderLink } from '../src/enderLink';

const refusal = link => {
	try {
		parseEnderLink(link);
	} catch (error) {
		expect(error).toBeInstanceOf(EnderLinkError);

		return error.message;
	}

	throw new Error(`${link} was opened`);
};

describe('an ender:// link', () => {
	test("names a mod's page in ender web by the index's own route", () => {
		expect(parseEnderLink('ender://mod/github/CaffeineMC/sodium')).toEqual({
			kind: 'mod',
			host: 'github',
			repo: 'CaffeineMC/sodium',
			route: '/mod/github/CaffeineMC/sodium',
		});
		expect(parseEnderLink('ender://mod/codeberg/a_b/c.d-e').route).toBe('/mod/codeberg/a_b/c.d-e');
	});

	test('names a pack on any host the index lists packs from', () => {
		for (const host of ['github', 'codeberg', 'gitlab', 'gist', 'modrinth']) {
			expect(parseEnderLink(`ender://pack/${host}/someone/thing`).route).toBe(`/pack/${host}/someone/thing`);
		}
	});

	test("a GitLab mod's nested group is one encoded segment of its route, as the index's mod links spell it", () => {
		expect(parseEnderLink('ender://mod/gitlab/reges/regedt32/snounder')).toMatchObject({
			repo: 'reges/regedt32/snounder',
			route: '/mod/gitlab/reges%2Fregedt32/snounder',
		});
	});

	test('reads the trailing slash some browsers add, a scheme in capitals, and a repository starting with a dot', () => {
		expect(parseEnderLink('ender://mod/github/a/b/').repo).toBe('a/b');
		expect(parseEnderLink('ENDER://mod/github/a/b').repo).toBe('a/b');
		expect(parseEnderLink('ender://mod/github/Nachosia/.visual-project').repo).toBe('Nachosia/.visual-project');
	});

	test('is what the index links, read back as the same mod or pack', () => {
		expect(parseEnderLink(enderLink('mod', { repo: 'a/b' })).repo).toBe('a/b');
		expect(parseEnderLink(enderLink('pack', { host: 'modrinth', repo: 'x/y' }))).toMatchObject({ host: 'modrinth' });
	});

	test('asking for anything but a page is refused, naming what it asked', () => {
		expect(refusal('ender://install/github/a/b')).toContain('asks for "install", where ender opens only mod or pack');
		expect(refusal('ender://import?url=https://example.com/x.mrpack')).toContain('query');
		expect(refusal('ender:///mod/github/a/b')).toContain('asks for ""');
	});

	test('another scheme, or no // after it, is refused', () => {
		for (const link of [
			'https://example.com/mod/github/a/b',
			'javascript:alert(1)',
			'ender:mod/github/a/b',
			'mod/github/a/b',
		]) {
			expect(refusal(link)).toContain('does not start with ender://');
		}
	});

	test('a host the index does not read a mod or pack from is refused', () => {
		expect(refusal('ender://mod/evil.example/a/b')).toContain(
			'a mod is on github, codeberg, gitlab, not "evil.example"',
		);
		expect(refusal('ender://mod/modrinth/a/b')).toContain('not "modrinth"');
		expect(refusal('ender://mod')).toContain('not ""');
	});

	test('a path step, an encoding, a query, a fragment or a stray character is refused before anything reads it', () => {
		expect(refusal('ender://mod/github/../etc')).toContain('".." is not a name the index has');
		expect(refusal('ender://mod/github/a/.')).toContain('"." is not a name');
		expect(refusal('ender://mod/github/%2e%2e/b')).toContain('encoded character');
		expect(refusal('ender://mod/github/a/b%0a--build')).toContain('encoded character');
		expect(refusal('ender://mod/github/a/b#install')).toContain('fragment');
		expect(refusal('ender://mod/github/a/b?install=1')).toContain('query');
		expect(refusal('ender://mod/github/a/b c')).toContain('"b c" is not a name');
		expect(refusal('ender://mod/github/a/b\n--build')).toContain('is not a name');
		expect(refusal('ender://mod/github/a\\b/c')).toContain('is not a name');
		expect(refusal('ender://mod/github/user@a/b')).toContain('"user@a" is not a name');
		expect(refusal('ender://mod/github/a/b"&calc')).toContain('is not a name');
	});

	test('the wrong number of parts for its host is refused', () => {
		expect(refusal('ender://mod/github/a')).toContain('a mod on github is named by owner/name');
		expect(refusal('ender://mod/github/a/b/c')).toContain('a mod on github is named by owner/name');
		expect(refusal('ender://pack/gitlab/a/b/c')).toContain('a pack on gitlab is named by owner/name');
		expect(refusal('ender://mod/gitlab/a/b/c/d/e')).toContain('with at most 3 groups as its owner');
		expect(refusal('ender://mod/github/a//b')).toContain('owner/name');
	});

	test('an empty or overlong link is refused, and the refusal does not repeat all of it', () => {
		expect(refusal('')).toContain('it is empty');

		const long = `ender://mod/github/a/${'b'.repeat(500)}`;
		const said = refusal(long);

		expect(said).toContain('longer than 400 characters');
		expect(said.length).toBeLessThan(200);
		expect(refusal(`ender://mod/github/a/${'b'.repeat(101)}`)).toContain('is not a name');
	});
});
