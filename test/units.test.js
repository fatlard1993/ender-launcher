import { mkdtemp, rm, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'bun:test';

import { offlineUuid } from '../src/auth';
import { parseModSpec, specFor } from '../src/commands/context';
import { parseArgv } from '../src/cli/parse';
import { coordinateToPath, coordinateToUrl } from '../src/meta/maven';
import { TOKEN_LEFT_OUT, crashReportSince, shownCommand } from '../src/launch';
import { allowed, applicableArguments } from '../src/meta/rules';
import { progress } from '../src/out';

describe('offline identity', () => {
	// Vanilla's own derivation; if this value moves, existing worlds stop recognizing the player.
	test('matches the known offline UUID for Notch', () => {
		expect(offlineUuid('Notch')).toBe('b50ad385-829d-3141-a216-7e7d7539ba7f');
	});

	test('is a version 3 uuid with the right variant', () => {
		const uuid = offlineUuid('someone-else');

		expect(uuid[14]).toBe('3');
		expect('89ab').toContain(uuid[19]);
	});
});

describe('maven coordinates', () => {
	test('resolves a plain coordinate', () => {
		expect(coordinateToPath('org.ow2.asm:asm:9.10.1')).toBe('org/ow2/asm/asm/9.10.1/asm-9.10.1.jar');
	});

	test('keeps the classifier, which distinguishes a natives jar from its own artifact', () => {
		expect(coordinateToPath('com.mojang:jtracy:1.14.38:natives-linux')).toBe(
			'com/mojang/jtracy/1.14.38/jtracy-1.14.38-natives-linux.jar',
		);
	});

	test('honors an explicit extension', () => {
		expect(coordinateToPath('net.fabricmc:intermediary:26.3@zip')).toEndWith('intermediary-26.3.zip');
	});

	test('joins onto a repository without doubling the separator', () => {
		expect(coordinateToUrl('a.b:c:1', 'https://maven.example/')).toBe('https://maven.example/a/b/c/1/c-1.jar');
	});
});

describe('rules', () => {
	test('no rules means allowed', () => {
		expect(allowed()).toBe(true);
		expect(allowed([])).toBe(true);
	});

	test('an unmatched os rule denies', () => {
		expect(allowed([{ action: 'allow', os: { name: 'nonesuch' } }])).toBe(false);
	});

	test('a later disallow overrides an earlier allow', () => {
		expect(allowed([{ action: 'allow' }, { action: 'disallow' }])).toBe(false);
	});

	test('features default to off', () => {
		expect(allowed([{ action: 'allow', features: { is_demo_user: true } }])).toBe(false);
		expect(allowed([{ action: 'allow', features: { is_demo_user: true } }], { is_demo_user: true })).toBe(true);
	});

	test('flattens argument entries and drops the ones that do not apply', () => {
		const flattened = applicableArguments([
			'--always',
			{ rules: [{ action: 'allow', features: { has_custom_resolution: true } }], value: ['--width', '1'] },
			{ rules: [{ action: 'allow' }], value: '--also' },
		]);

		expect(flattened).toEqual(['--always', '--also']);
	});
});

describe('argument parsing', () => {
	const spec = {
		instance: { alias: 'i' },
		verbose: { type: 'boolean', alias: 'v' },
		limit: { type: 'number', alias: 'n', default: 8 },
		dryRun: { type: 'boolean' },
	};

	test('takes any number of positionals', () => {
		expect(parseArgv(['a', 'b', 'c'], spec).positionals).toEqual(['a', 'b', 'c']);
	});

	test('accepts kebab-case for a camelCase flag', () => {
		expect(parseArgv(['--dry-run'], spec).flags.dryRun).toBe(true);
		expect(parseArgv(['--no-dry-run'], spec).flags.dryRun).toBe(false);
	});

	test('reads a value inline or as the next token, an inline one whole past its first =', () => {
		expect(parseArgv(['--limit=3'], spec).flags.limit).toBe(3);
		expect(parseArgv(['--limit', '3'], spec).flags.limit).toBe(3);
		expect(parseArgv(['--instance=a=b'], spec).flags.instance).toBe('a=b');
		expect(() => parseArgv(['--verbose=yes'], spec)).toThrow('takes no value');
	});

	test('a flag that wants a number refuses a word, rather than carrying NaN into the command', () => {
		expect(() => parseArgv(['--limit', 'many'], spec)).toThrow('--limit wants a number, not "many"');
		expect(() => parseArgv(['--limit='], spec)).toThrow('wants a number');
		expect(() => parseArgv(['-n', 'x'], spec)).toThrow('-n wants a number');
	});

	test('groups short booleans and lets the last one take a value', () => {
		const { flags } = parseArgv(['-vi', 'suite'], spec);

		expect(flags.verbose).toBe(true);
		expect(flags.instance).toBe('suite');
	});

	test('refuses a value flag buried inside a group', () => {
		expect(() => parseArgv(['-iv', 'suite'], spec)).toThrow();
	});

	test('applies defaults and rejects unknown flags', () => {
		expect(parseArgv([], spec).flags.limit).toBe(8);
		expect(() => parseArgv(['--nope'], spec)).toThrow('Unknown flag');
	});

	test('passes everything after -- through untouched', () => {
		expect(parseArgv(['go', '--', '-Xmx8G', '--limit'], spec).rest).toEqual(['-Xmx8G', '--limit']);
	});
});

describe('mod specs', () => {
	test('a bare name is a mod id for the index, and a bare owner/repo is that repository', () => {
		expect(parseModSpec('sodium')).toEqual({ source: 'index', id: 'sodium' });
		expect(parseModSpec('CaffeineMC/sodium')).toEqual({ source: 'github', id: 'CaffeineMC/sodium' });
	});

	// Search prints these; pasted into add, each has to reach the source it was found in.
	test('a search hit is written so it reads back to its own source', () => {
		for (const source of ['github', 'codeberg', 'gitlab', 'modrinth', 'curseforge']) {
			expect(parseModSpec(specFor(source, 'owner/some-mod'))).toEqual({ source, id: 'owner/some-mod' });
			expect(parseModSpec(specFor(source, 'some-mod')).source).toBe(source);
		}
	});

	test('understands source prefixes', () => {
		expect(parseModSpec('cf:jei').source).toBe('curseforge');
	});

	test('pins on the last @, so a version containing + or - survives', () => {
		expect(parseModSpec('mr:fabric-api@0.160.6+26.3')).toEqual({
			source: 'modrinth',
			id: 'fabric-api',
			version: '0.160.6+26.3',
		});
	});

	test('treats paths and urls as their own sources', () => {
		expect(parseModSpec('./build/libs/a.jar').source).toBe('local');
		expect(parseModSpec('https://example.com/a.jar').source).toBe('url');
	});
});

describe('progress without a terminal', () => {
	const watched = () => {
		const written = [];
		let clock = 0;
		const bar = progress({ live: false, now: () => clock, write: text => written.push(text) });

		return { bar, written, at: time => (clock = time) };
	};

	test('a step done within two seconds says nothing', () => {
		const { bar, written, at } = watched();

		bar.update('   assets 1/2');
		at(1999);
		bar.update('   assets 2/2');
		bar.clear();

		expect(written).toEqual([]);
	});

	test('a long one is seen moving every two seconds, and ends on where it finished', () => {
		const { bar, written, at } = watched();

		at(2000);
		bar.update('   assets 10/400');
		at(3000);
		bar.update('   assets 20/400');
		at(4000);
		bar.update('   assets 30/400');
		bar.update('   assets 400/400');
		bar.clear();

		expect(written).toEqual(['   assets 10/400\n', '   assets 30/400\n', '   assets 400/400\n']);
	});
});

describe('how the game ended', () => {
	test('finds the crash report written during this run, not an older one', async () => {
		const gameDir = await mkdtemp(join(tmpdir(), 'ender-crash-'));

		try {
			const older = join(gameDir, 'crash-reports', 'crash-old.txt');
			const newer = join(gameDir, 'crash-reports', 'crash-new.txt');

			await Bun.write(older, 'old');
			await utimes(older, new Date(1000), new Date(1000));
			expect(await crashReportSince(gameDir, Date.now() - 1000)).toBeUndefined();

			await Bun.write(newer, 'new');
			expect(await crashReportSince(gameDir, Date.now() - 1000)).toBe(newer);
			expect(await crashReportSince(join(gameDir, 'nothing'), 0)).toBeUndefined();
		} finally {
			await rm(gameDir, { recursive: true, force: true });
		}
	});
});

describe('the command --dry-run prints', () => {
	const token = 'eyJhbGciOiJIUzI1NiJ9.live-minecraft-session';
	const command = [
		'java',
		'-Xmx4G',
		'net.minecraft.client.main.Main',
		'--accessToken',
		token,
		'--username',
		'Ada Lovelace',
	];

	test("leaves out a Microsoft account's token, which signs in as its player to anyone who reads it", () => {
		const shown = shownCommand(command, { online: true, accessToken: token });

		expect(shown).not.toContain(token);
		expect(shown).toBe(
			`java -Xmx4G net.minecraft.client.main.Main --accessToken ${TOKEN_LEFT_OUT} --username "Ada Lovelace"`,
		);
	});

	test("keeps an offline player's token, which signs in as no one", () => {
		expect(shownCommand(['--accessToken', '0'], { online: false, accessToken: '0' })).toBe('--accessToken 0');
	});
});
