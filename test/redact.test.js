import { mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

let home;
let previous;

beforeEach(async () => {
	home = await mkdtemp(join(tmpdir(), 'ender-redact-'));
	previous = process.env.ENDER_HOME;
	process.env.ENDER_HOME = home;
});

afterEach(async () => {
	if (previous === undefined) delete process.env.ENDER_HOME;
	else process.env.ENDER_HOME = previous;

	await rm(home, { recursive: true, force: true });
});

const ACCESS = 'eyJhbGciOiJIUzI1NiJ9.eyJ4dWlkIjoiMjUzNTQwNTI5MDAwMDAwMCJ9.c2lnbmVkQnlNaW5lY3JhZnRTZXJ2aWNlcw';
const GITHUB = 'ghp_0123456789abcdefghijklmnopqrstuvwxyzAB';

/** Runs `work` with every line ender prints or warns kept, and answers them as one text. */
const printed = async work => {
	const lines = [];
	const real = { log: console.log, warn: console.warn, error: console.error };
	const keep = (...args) => lines.push(args.join(' '));

	Object.assign(console, { log: keep, warn: keep, error: keep });

	try {
		const result = await work();

		return { text: lines.join('\n'), result };
	} finally {
		Object.assign(console, real);
	}
};

describe('tokens ender writes or prints', () => {
	test("are left out of a game's output, in the terminal and in its launch log, however its chunks split them", async () => {
		const { runCopying, TOKEN_LEFT_OUT } = await import('../src/launch');
		const chunks = [];
		const sink = { write: chunk => chunks.push(Buffer.from(chunk).toString()) };
		const log = join(home, 'launch.log');
		const half = ACCESS.length / 2;
		const script = `process.stdout.write(${JSON.stringify(`Session ${ACCESS.slice(0, half)}`)}); await Bun.sleep(50); process.stdout.write(${JSON.stringify(`${ACCESS.slice(half)} ready\n`)}); console.error(${JSON.stringify(ACCESS)})`;

		await runCopying([process.execPath, '-e', script], { cwd: home, env: process.env }, log, {
			out: sink,
			err: sink,
			secrets: [ACCESS],
		});

		const shown = chunks.join('');
		const kept = await Bun.file(log).text();

		for (const text of [shown, kept]) {
			expect(text).not.toContain(ACCESS);
			expect(text).toContain(`Session ${TOKEN_LEFT_OUT} ready`);
		}
	});

	/** An instance whose game is a script that prints the command it was started with, played by a signed in account. */
	const launchable = async () => {
		const instances = await import('../src/instance');
		const accounts = await import('../src/auth/accounts');
		const java = join(home, 'java');
		const manifest = await instances.create('survival');

		await writeFile(
			java,
			'#!/bin/sh\nif [ "$1" = "-version" ]; then echo \'openjdk version "21.0.1"\' >&2; exit 0; fi\necho "started as: $*"\necho "and its errors: $*" >&2\n',
			{ mode: 0o755 },
		);
		await instances.writeLock('survival', { mods: [] });
		await accounts.writeAccounts({
			active: 'Ada',
			accounts: {
				Ada: {
					kind: 'microsoft',
					name: 'Ada',
					uuid: 'a1',
					clientId: 'cid',
					token: ACCESS,
					expiresAt: Date.now() + 864e5,
				},
			},
		});

		const plan = {
			id: '26.3',
			versionType: 'release',
			assetIndexId: '26',
			javaMajor: 21,
			libraries: [],
			clientJar: { path: join(home, 'client.jar') },
			nativesDirectory: join(home, 'natives', '26.3'),
			jvmArguments: [],
			mainClass: 'net.minecraft.client.main.Main',
			gameArguments: ['--username', '${auth_player_name}', '--accessToken', '${auth_access_token}'],
		};
		const options = { javaPath: java, memory: { min: 512, max: 1024 }, sandbox: { setting: 'off' } };

		return { plan, manifest, options };
	};

	test.skipIf(process.platform === 'win32')(
		'are left out of the command ender launch --dry-run prints, which the game is started with',
		async () => {
			const { launch, TOKEN_LEFT_OUT } = await import('../src/launch');
			const { plan, manifest, options } = await launchable();
			const { text } = await printed(() => launch(plan, manifest, { ...options, dryRun: true }));

			expect(text).toContain(`--accessToken ${TOKEN_LEFT_OUT}`);
			expect(text).not.toContain(ACCESS);
		},
	);

	test.skipIf(process.platform === 'win32')(
		"are left out of a launched game's output, in the terminal and in the launch log ender crash reads",
		async () => {
			const { launch, TOKEN_LEFT_OUT } = await import('../src/launch');
			const { launchLogsDir } = await import('../src/paths');
			const { plan, manifest, options } = await launchable();
			const shown = [];
			const real = { out: process.stdout.write, err: process.stderr.write };
			const keep = chunk => shown.push(Buffer.from(chunk).toString()) > 0;

			process.stdout.write = keep;
			process.stderr.write = keep;

			try {
				await printed(() => launch(plan, manifest, options));
			} finally {
				process.stdout.write = real.out;
				process.stderr.write = real.err;
			}

			const logs = await readdir(launchLogsDir('survival'));
			const kept = await Bun.file(join(launchLogsDir('survival'), logs[0])).text();

			for (const text of [shown.join(''), kept]) {
				expect(text).toContain(`Main --username Ada --accessToken ${TOKEN_LEFT_OUT}\n`);
				expect(text).toContain(
					`and its errors: -Xms512M -Xmx1024M net.minecraft.client.main.Main --username Ada --accessToken ${TOKEN_LEFT_OUT}`,
				);
				expect(text).not.toContain(ACCESS);
			}
		},
	);

	test('are left out of an error ender prints, as one naming a token pasted in the wrong place', async () => {
		const { main } = await import('../src/cli');
		const { text } = await printed(() => main(['account', 'use', GITHUB]));

		expect(text).toContain('No account named');
		expect(text).not.toContain(GITHUB);
	});

	test("are left out of what ender crash reads from a JVM crash file, which holds the game's whole command line", async () => {
		const instances = await import('../src/instance');
		const { recordLaunch, writeLastGood } = await import('../src/instance/history');
		const { crash } = await import('../src/commands/crash');
		const manifest = await instances.create('survival');
		const jvmCrash = join(home, 'hs_err_pid42.log');

		await instances.writeLock('survival', { mods: [] });
		await writeLastGood('survival', { mods: [] });
		await writeFile(
			jvmCrash,
			[
				`java.lang.NoClassDefFoundError: ${ACCESS}`,
				`java_command: net.minecraft.client.main.Main --username Ada --accessToken ${ACCESS} --userType msa`,
			].join('\n'),
		);
		await recordLaunch(manifest.name, { code: 1, jvmCrash });

		const asked = [];
		const file = async (kind, answer) => {
			asked.push(JSON.stringify(answer));

			return { url: 'https://example.invalid/1' };
		};
		const read = await printed(() => crash({ positionals: ['survival'], flags: {} }, { file }));
		const json = await printed(() => crash({ positionals: ['survival'], flags: { json: true } }, { file }));
		const shared = await printed(() =>
			crash({ positionals: ['survival'], flags: { share: true, json: true } }, { file }),
		);

		for (const text of [read.text, json.text, shared.text, ...asked]) expect(text).not.toContain(ACCESS);
		expect(read.text).toContain('NoClassDefFoundError');
	});

	test('are not handed to the game in the environment ender runs with, which keeps what Java, the locale and the display need', async () => {
		const { gameEnv } = await import('../src/launch');
		const env = gameEnv(
			{
				GITHUB_TOKEN: GITHUB,
				GH_TOKEN: GITHUB,
				CURSEFORGE_API_KEY: 'cf-key',
				ENDER_WEB_KEY: 'ab'.repeat(32),
				JAVA_HOME: '/opt/java',
				LANG: 'en_US.UTF-8',
				DISPLAY: ':0',
				PATH: '/usr/bin',
			},
			{ MOD_SETTING: 'on' },
		);

		expect(env).toEqual({
			JAVA_HOME: '/opt/java',
			LANG: 'en_US.UTF-8',
			DISPLAY: ':0',
			PATH: '/usr/bin',
			MOD_SETTING: 'on',
		});
	});

	test("are left out of the JVM's crash files written during a launch, the rest of each byte for byte, and older ones untouched", async () => {
		const { scrubJvmCrashes } = await import('../src/launch');
		const started = Date.now() - 1000;
		const fresh = join(home, 'hs_err_pid42.log');
		const old = join(home, 'hs_err_pid41.log');
		const bytes = Buffer.concat([
			Buffer.from(`java_command: net.minecraft.client.main.Main --accessToken ${ACCESS} --userType msa\n`),
			Buffer.from([0xff, 0xfe, 0xe9, 0x0a]),
		]);

		await writeFile(fresh, bytes);
		await writeFile(old, bytes);
		await utimes(old, new Date(started - 60_000), new Date(started - 60_000));

		await scrubJvmCrashes(home, started, [ACCESS]);

		const { TOKEN_LEFT_OUT } = await import('../src/redact');

		expect(await readFile(fresh)).toEqual(
			Buffer.from(bytes.toString('latin1').replace(ACCESS, TOKEN_LEFT_OUT), 'latin1'),
		);
		expect(await readFile(old)).toEqual(bytes);
	});
});
