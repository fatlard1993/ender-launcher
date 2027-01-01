import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, test } from 'bun:test';

import { formula, sumsOf } from '../scripts/formula';
import { chocolateyPackage } from '../scripts/chocolatey';
import { ARCHES, desktopFiles, nfpmConfig } from '../scripts/nfpm';
import { aurPackage } from '../scripts/pkgbuild';
import { scoopManifest } from '../scripts/scoop';
import { IDENTITY, PRIVACY_POLICY, wingetManifests } from '../scripts/winget';

/** A file of this repository as written, whatever line endings git checked it out with: CRLF on Windows. */
const textOf = async path => (await Bun.file(path).text()).replaceAll('\r\n', '\n');

const sums = sumsOf(
	['darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64', 'windows-x64.exe']
		.map((target, at) => `${String(at).repeat(64)}  ender-${target}`)
		.join('\n'),
);

describe('the Scoop manifest', () => {
	test('installs the Windows binary as ender.exe, checked by its sha256, with a Start menu entry that opens ender web', () => {
		const manifest = scoopManifest('0.2.0', sums);

		expect(manifest.architecture['64bit']).toEqual({
			url: 'https://github.com/fatlard1993/ender-launcher/releases/download/v0.2.0/ender-windows-x64.exe#/ender.exe',
			hash: '4'.repeat(64),
		});
		expect(manifest.bin).toBe('ender.exe');
		expect(manifest.shortcuts).toEqual([['ender.exe', 'Ender', 'web --until-idle']]);
	});

	test("finds each next release's binary and its sha256 in that release's SHA256SUMS", () => {
		const { autoupdate } = scoopManifest('0.2.0', sums);
		const url = autoupdate.architecture['64bit'].url.replaceAll('$version', '0.3.0');
		const listing = `${'9'.repeat(64)}  ender-linux-x64\n${'8'.repeat(64)}  ender-windows-x64.exe`;
		const hash = new RegExp(autoupdate.hash.regex.replace('$sha256', '([a-fA-F0-9]{64})')).exec(listing)[1];

		expect(url).toBe(
			'https://github.com/fatlard1993/ender-launcher/releases/download/v0.3.0/ender-windows-x64.exe#/ender.exe',
		);
		expect(autoupdate.hash.url).toEndWith('/v$version/SHA256SUMS');
		expect(hash).toBe('8'.repeat(64));
	});

	test('is not written for a release without a Windows binary', () => {
		expect(() => scoopManifest('0.2.0', sumsOf(`${'0'.repeat(64)}  ender-linux-x64`))).toThrow(
			'No sha256 for ender-windows-x64.exe',
		);
	});
});

describe('the Chocolatey package', () => {
	const withSetup = sumsOf(`${'b'.repeat(64)}  Ender-Setup.exe`);

	test("runs the release's installer silently, checked by its sha256", () => {
		const install = chocolateyPackage('0.2.0', withSetup)['tools/chocolateyinstall.ps1'];

		expect(install).toContain(
			"url64bit       = 'https://github.com/fatlard1993/ender-launcher/releases/download/v0.2.0/Ender-Setup.exe'",
		);
		expect(install).toContain(`checksum64     = '${'b'.repeat(64)}'`);
		expect(install).toContain("silentArgs     = '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP-'");
	});

	test('names the release and where its package comes from, each field plain text XML takes as it is', () => {
		const nuspec = chocolateyPackage('0.2.0', withSetup)['ender.nuspec'];

		expect(nuspec).toContain('<version>0.2.0</version>');
		expect(nuspec).toContain(
			'<packageSourceUrl>https://github.com/fatlard1993/ender-launcher/blob/main/scripts/chocolatey.js</packageSourceUrl>',
		);
		const metadata = nuspec
			.slice(nuspec.indexOf('<metadata>') + 10, nuspec.indexOf('</metadata>'))
			.trim()
			.split('\n');

		expect(metadata.every(line => /^\s*<(\w+)>[^<>&]+<\/\1>$/.test(line))).toBe(true);
	});

	test('passes Install-ChocolateyPackage each setting by name, from a variable, as PowerShell splats only a variable', () => {
		const install = chocolateyPackage('0.2.0', withSetup)['tools/chocolateyinstall.ps1'];

		expect(install).toContain('$packageArgs = @{');
		expect(install).toContain('Install-ChocolateyPackage @packageArgs');
		expect(install).not.toContain('Install-ChocolateyPackage @{');
	});

	test.if(process.platform === 'win32')(
		'reaches Install-ChocolateyPackage with the installer and its sha256 when PowerShell runs it',
		async () => {
			const folder = await mkdtemp(join(tmpdir(), 'ender-choco-'));
			const script = join(folder, 'chocolateyinstall.ps1');

			try {
				await writeFile(script, chocolateyPackage('0.2.0', withSetup)['tools/chocolateyinstall.ps1']);

				const ran = Bun.spawnSync([
					'powershell',
					'-NoProfile',
					'-Command',
					`function Install-ChocolateyPackage { param($packageName, $fileType, $url64bit, $checksum64, $checksumType64, $silentArgs, $validExitCodes) Write-Output "$packageName|$url64bit|$checksum64" }; . '${script}'`,
				]);

				expect(ran.stdout.toString().trim()).toBe(
					`ender|https://github.com/fatlard1993/ender-launcher/releases/download/v0.2.0/Ender-Setup.exe|${'b'.repeat(64)}`,
				);
			} finally {
				await rm(folder, { recursive: true, force: true });
			}
		},
	);

	test('is the one the release pushes, once the release it installs from is published, installed and uninstalled first, and not without its key', async () => {
		const release = await textOf('.github/workflows/release.yml');
		const job = release.slice(release.indexOf('  chocolatey:'), release.indexOf('  publish:'));
		const pushing = await textOf('.github/workflows/chocolatey.yml');

		expect(job).toContain('needs: publish');
		expect(job).toContain('uses: ./.github/workflows/chocolatey.yml');
		expect(job).toContain('release: ${{ github.ref_name }}');
		expect(pushing).toContain('bun scripts/chocolatey.js $version release/SHA256SUMS choco');

		const guard = pushing.indexOf('if (-not $env:CHOCOLATEY_API_KEY)');
		const installed = pushing.indexOf('choco install ender --source');
		const uninstalled = pushing.indexOf('choco uninstall ender');
		const pushed = pushing.indexOf('choco push');

		expect(guard).toBeGreaterThan(-1);
		expect(installed).toBeGreaterThan(guard);
		expect(uninstalled).toBeGreaterThan(installed);
		expect(pushed).toBeGreaterThan(uninstalled);
		expect(() => chocolateyPackage('0.2.0', sums)).toThrow('No sha256 for Ender-Setup.exe');
	});
});

describe('the winget manifests', () => {
	const withSetup = sumsOf(`${'a'.repeat(64)}  Ender-Setup.exe`);
	const read = manifests =>
		Object.fromEntries(Object.entries(manifests).map(([path, text]) => [path.split('/').at(-1), Bun.YAML.parse(text)]));

	test('install the Inno installer for the user alone, checked by its sha256, at the path winget-pkgs keeps them', () => {
		const manifests = wingetManifests('0.2.0', withSetup);
		const installer = read(manifests)['fatlard1993.Ender.installer.yaml'];

		expect(Object.keys(manifests).every(path => path.startsWith('manifests/f/fatlard1993/Ender/0.2.0/'))).toBe(true);
		expect(installer).toMatchObject({
			PackageIdentifier: 'fatlard1993.Ender',
			PackageVersion: '0.2.0',
			InstallerType: 'inno',
			Scope: 'user',
			RequireExplicitUpgrade: true,
			Installers: [
				{
					Architecture: 'x64',
					InstallerUrl: 'https://github.com/fatlard1993/ender-launcher/releases/download/v0.2.0/Ender-Setup.exe',
					InstallerSha256: 'A'.repeat(64),
				},
			],
		});
	});

	test('match what installer/ender.iss installs, so winget knows the program it installed', async () => {
		const iss = await textOf('installer/ender.iss');
		const installer = read(wingetManifests('0.2.0', withSetup))['fatlard1993.Ender.installer.yaml'];

		expect(iss).toContain(`AppId={${IDENTITY.productCode.replace('_is1', '')}`);
		expect(iss).toContain(`AppName=${IDENTITY.name}\n`);
		expect(iss).toContain(`AppPublisher=${IDENTITY.publisher}\n`);
		expect(iss).toContain('PrivilegesRequired=lowest');
		expect(installer.AppsAndFeaturesEntries).toEqual([{ ProductCode: IDENTITY.productCode }]);
	});

	test('link the privacy policy this repository keeps, as winget asks of a program that handles sign-ins', async () => {
		const locale = read(wingetManifests('0.2.0', withSetup))['fatlard1993.Ender.locale.en-US.yaml'];

		expect(locale.PrivacyUrl).toBe(`https://github.com/fatlard1993/ender-launcher/blob/main/${PRIVACY_POLICY}`);
		expect(await textOf(PRIVACY_POLICY)).toStartWith('# Privacy\n');
	});

	test('are the ones the release keeps up to date, under the same identifier', async () => {
		const release = await textOf('.github/workflows/release.yml');

		expect(release).toContain(`identifier: ${IDENTITY.id}\n`);
		expect(release).toContain("installers-regex: 'Ender-Setup\\.exe$'");
		expect(release).toContain('bun scripts/scoop.js "${GITHUB_REF_NAME#v}" dist/SHA256SUMS > bucket/bucket/ender.json');
	});

	test('are not written for a release without the installer', () => {
		expect(() => wingetManifests('0.2.0', sums)).toThrow('No sha256 for Ender-Setup.exe');
	});
});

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

describe('the .deb and .rpm', () => {
	const config = arch => nfpmConfig({ version: '0.2.0', arch, dist: 'dist', staged: 'stage', repository: '/repo' });
	const placed = (arch, dst) => config(arch).contents.filter(entry => entry.dst === dst);

	test("installs each architecture's binary as /usr/bin/ender, runnable by everyone", () => {
		for (const [arch, target] of Object.entries(ARCHES)) {
			expect(placed(arch, '/usr/bin/ender')).toEqual([
				{ src: `dist/ender-${target}`, dst: '/usr/bin/ender', file_info: { mode: 0o755 } },
			]);
		}
	});

	test('carries the license where Debian and Fedora each look for it', () => {
		expect(placed('amd64', '/usr/share/doc/ender/copyright')[0]).toMatchObject({
			src: '/repo/LICENSE',
			packager: 'deb',
		});
		expect(placed('amd64', '/usr/share/licenses/ender/LICENSE')[0]).toMatchObject({
			src: '/repo/LICENSE',
			packager: 'rpm',
		});
	});

	test('puts in the app menu an Ender that runs the installed binary, and makes it what opens ender:// links', () => {
		const files = desktopFiles();

		for (const name of Object.keys(files)) expect(placed('amd64', `/usr/share/applications/${name}`)).toHaveLength(1);
		expect(files['ender-launcher.desktop']).toContain('Exec="/usr/bin/ender" "web" "--until-idle"');
		expect(files['ender-launcher-links.desktop']).toContain('MimeType=x-scheme-handler/ender;');
		expect(files['ender-launcher-links.desktop']).toContain('Exec="/usr/bin/ender" "open" "--" %u');
	});

	test('refuses an architecture the release has no Linux binary for', () => {
		expect(() => config('riscv64')).toThrow('No Linux binary for riscv64');
	});
});

describe('the release workflow', () => {
	const steps = async () => {
		const workflow = Bun.YAML.parse(await textOf(join(import.meta.dir, '../.github/workflows/release.yml')));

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

	test('publishes the .deb and .rpm only after one of each installed and ran', async () => {
		const workflow = Bun.YAML.parse(await textOf(join(import.meta.dir, '../.github/workflows/release.yml')));
		const linux = workflow.jobs.linux.steps.map(step => step.name ?? step.uses);
		const gather = workflow.jobs.publish.steps.find(step => step.name === 'gather');

		expect(workflow.jobs.publish.needs).toContain('linux');
		expect(gather.run).toContain('artifacts/linux/*');
		expect(linux.indexOf('the .deb installs, runs and uninstalls')).toBeGreaterThan(linux.indexOf('packages'));
		expect(linux.indexOf('the .rpm installs and runs on Fedora')).toBeGreaterThan(linux.indexOf('packages'));
		expect(linux.at(-1)).toBe('actions/upload-artifact@v7');
		expect(workflow.jobs.linux.steps.find(step => step.name === 'nfpm').run).toMatch(/sha256sum -c/);
	});

	test("the installer opens ender only when someone watched it install, never in a package manager's silent run", async () => {
		const script = await textOf(join(import.meta.dir, '../installer/ender.iss'));
		const run = script.split('[Run]')[1].split('\n[')[0];

		for (const line of run.split('\n').filter(line => line.includes('Filename:')))
			expect(line).toContain('skipifsilent');
	});
});
