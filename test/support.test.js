import { describe, expect, test } from 'bun:test';

import { supportOf } from '../src/mods/support';

describe('how an author takes support', () => {
	test('names each link for where it leads', () => {
		expect(
			supportOf({
				funding: [
					{ platform: 'github', url: 'https://github.com/sponsors/someone' },
					{ platform: 'custom', url: 'https://www.someone.example/donate' },
				],
			}),
		).toEqual([
			{ url: 'https://github.com/sponsors/someone', label: 'GitHub Sponsors' },
			{ url: 'https://www.someone.example/donate', label: 'someone.example' },
		]);
	});

	test('tells apart two accounts on one platform by their names, and lists a link given twice once', () => {
		expect(
			supportOf({
				funding: [
					{ from: 'repository', platform: 'ko_fi', url: 'https://ko-fi.com/rk_01' },
					{ from: 'modrinth', platform: 'ko_fi', url: 'https://ko-fi.com/florianreuth' },
					{ from: 'readme', platform: 'ko_fi', url: 'https://ko-fi.com/florianreuth/' },
					{ from: 'repository', platform: 'patreon', url: 'https://patreon.com/someone' },
				],
			}),
		).toEqual([
			{ url: 'https://ko-fi.com/rk_01', label: 'Ko-fi rk_01' },
			{ url: 'https://ko-fi.com/florianreuth', label: 'Ko-fi florianreuth' },
			{ url: 'https://patreon.com/someone', label: 'Patreon' },
		]);
	});

	test('leaves out a link that is not a web address, and lists the rest', () => {
		expect(
			supportOf({
				funding: [
					{ platform: 'ko_fi', url: 'https://ko-fi.com/someone' },
					{ platform: 'ko_fi', url: 'ko-fi dot com slash someone' },
					{ platform: 'custom', url: 'not a link' },
					{ platform: 'custom', url: 'javascript:alert(1)' },
					{ platform: 'patreon' },
					{ platform: 'patreon', url: 'https://patreon.com/someone' },
				],
			}),
		).toEqual([
			{ url: 'https://ko-fi.com/someone', label: 'Ko-fi' },
			{ url: 'https://patreon.com/someone', label: 'Patreon' },
		]);
	});
});
