import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, test } from 'bun:test';

import { formula, sumsOf } from '../scripts/formula';
import { aurPackage } from '../scripts/pkgbuild';

const sums = sumsOf(
	['darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64', 'windows-x64.exe']
		.map((target, at) => `${String(at).repeat(64)}  ender-${target}`)
		.join('\n'),
);

describe('the Homebrew formula', () => {
	test("installs each system and chip's own binary, checked by its sha256", () => {
		const written = formula('0.2.0', sums);

		expect(written).toContain('version "0.2.0"');
		expect(written).toContain(
			'  on_macos do\n    depends_on macos: :ventura\n\n    on_arm do\n      url "https://github.com/fatlard1993/ender-launcher/releases/download/v0.2.0/ender-darwin-arm64"\n      sha256 "' +
				'0'.repeat(64),
		);
		expect(written).toContain('  on_linux do\n    on_arm do\n');
		expect(written).toContain(`ender-linux-x64"\n      sha256 "${'3'.repeat(64)}"`);
		expect(written).toContain('bin.install Dir["ender-*"].first => "ender"');
	});

	test('says what to type first once brew has installed it', () => {
		expect(formula('0.2.0', sums)).toContain('Start with: ender new survival, then ender launch');
	});

	test('is not written for a release missing a binary', () => {
		expect(() => formula('0.2.0', sumsOf(`${'0'.repeat(64)}  ender-darwin-arm64`))).toThrow(
			'No sha256 for ender-darwin-x64',
		);
	});
});

describe('install.sh', () => {
	const scratch = mkdtemp(join(tmpdir(), 'ender-install-'));

	afterAll(async () => rm(await scratch, { recursive: true, force: true }));

	/** install.sh run on an Apple silicon Mac reporting macOS `version`, downloading from a folder with nothing in it. */
	const onMac = async version => {
		const directory = await mkdtemp(join(await scratch, 'mac-'));
		const bin = join(directory, 'bin');

		await Bun.$`mkdir -p ${bin} ${join(directory, 'releases')}`;
		await writeFile(join(bin, 'uname'), '#!/bin/sh\ncase "$1" in -s) echo Darwin ;; -m) echo arm64 ;; esac\n');
		await writeFile(join(bin, 'sw_vers'), `#!/bin/sh\necho ${version}\n`);
		await chmod(join(bin, 'uname'), 0o755);
		await chmod(join(bin, 'sw_vers'), 0o755);

		const child = Bun.spawn(['sh', join(import.meta.dir, '..', 'install.sh')], {
			env: {
				...process.env,
				PATH: `${bin}:${process.env.PATH}`,
				ENDER_INSTALL: join(directory, 'installed'),
				ENDER_RELEASES: `file://${join(directory, 'releases')}`,
			},
			stdout: 'pipe',
			stderr: 'pipe',
		});

		return { code: await child.exited, output: (await child.stdout.text()) + (await child.stderr.text()) };
	};

	test('refuses a Mac older than macOS 13 before downloading anything', async () => {
		const { code, output } = await onMac('12.7.4');

		expect(code).toBe(1);
		expect(output).toContain('needs macOS 13 or later, and this Mac has 12.7.4; nothing was installed');
		expect(output).not.toContain('Downloading');
	});

	test('downloads for macOS 13', async () => {
		expect((await onMac('13.6.1')).output).toContain('Downloading ender-darwin-arm64');
	});
});

describe("the AUR's ender-bin", () => {
	const license = 'f'.repeat(64);
	const { pkgbuild, srcinfo } = aurPackage('0.2.0', sums, license);

	test('says in .SRCINFO what bash reads out of its PKGBUILD, which the AUR shows in its place', async () => {
		const read = Bun.spawnSync([
			'bash',
			'-c',
			`set -e; eval "$1"; for name in pkgver pkgdesc url; do echo "$name = \${!name}"; done
			for name in arch license provides conflicts options source sha256sums source_x86_64 sha256sums_x86_64 source_aarch64 sha256sums_aarch64; do
				eval 'for value in "\${'$name'[@]}"; do echo "$name = $value"; done'
			done`,
			'bash',
			pkgbuild,
		]);

		expect(read.exitCode).toBe(0);

		const lines = srcinfo.split('\n').map(line => line.trim());

		for (const line of read.stdout.toString().trim().split('\n')) expect(lines).toContain(line);
	});

	test("installs each architecture's binary, checked by the release's sha256, as /usr/bin/ender", () => {
		expect(pkgbuild).toContain(
			`source_x86_64=("ender-0.2.0-x86_64::https://github.com/fatlard1993/ender-launcher/releases/download/v0.2.0/ender-linux-x64")`,
		);
		expect(pkgbuild).toContain(`sha256sums_x86_64=('${sums.get('ender-linux-x64')}')`);
		expect(pkgbuild).toContain(`sha256sums_aarch64=('${sums.get('ender-linux-arm64')}')`);
		expect(pkgbuild).toContain(`sha256sums=('${license}')`);
		expect(pkgbuild).toContain('install -D -m755 "ender-${pkgver}-${CARCH}" "${pkgdir}/usr/bin/ender"');
	});

	test('refuses a release with a Linux binary missing from its sums', () => {
		expect(() => aurPackage('0.2.0', sumsOf(`${'0'.repeat(64)}  ender-linux-x64`), license)).toThrow(
			'No sha256 for ender-linux-arm64',
		);
	});
});

describe('the release workflow', () => {
	const steps = async () => {
		const workflow = Bun.YAML.parse(await Bun.file(join(import.meta.dir, '../.github/workflows/release.yml')).text());

		return { job: workflow.jobs.publish, names: workflow.jobs.publish.steps.map(step => step.name ?? step.uses) };
	};

	test('attests every file it publishes, by the sums it publishes, before the release exists', async () => {
		const { job, names } = await steps();
		const attest = job.steps.find(step => step.uses?.startsWith('actions/attest'));

		expect(attest.with['subject-checksums']).toBe('dist/SHA256SUMS');
		expect(names.indexOf(attest.name)).toBeLessThan(names.indexOf('publish'));
		expect(names.indexOf(attest.name)).toBeGreaterThan(names.indexOf('gather'));
		expect(job.permissions).toMatchObject({ contents: 'write', 'id-token': 'write', attestations: 'write' });
	});

	test("the installer opens ender only when someone watched it install, never in a package manager's silent run", async () => {
		const script = await Bun.file(join(import.meta.dir, '../installer/ender.iss')).text();
		const run = script.split('[Run]')[1].split('\n[')[0];

		for (const line of run.split('\n').filter(line => line.includes('Filename:')))
			expect(line).toContain('skipifsilent');
	});
});
