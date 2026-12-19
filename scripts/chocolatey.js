import { join } from 'node:path';

import { sumsOf } from './formula';

const REPOSITORY = 'https://github.com/fatlard1993/ender-launcher';
const RELEASES = `${REPOSITORY}/releases/download`;

/**
 * The Chocolatey package for a release, by the path each file takes in it: its nuspec, and the script that runs the
 * Inno installer silently, checked by its sha256. ender updates itself where that installer puts it, as with winget.
 */
export const chocolateyPackage = (version, sums) => {
	const sha = sums.get('Ender-Setup.exe');

	if (!sha) throw new Error('No sha256 for Ender-Setup.exe');

	const fields = {
		id: 'ender',
		version,
		title: 'Ender',
		authors: 'fatlard1993',
		owners: 'fatlard1993',
		projectUrl: REPOSITORY,
		packageSourceUrl: `${REPOSITORY}/blob/main/scripts/chocolatey.js`,
		projectSourceUrl: REPOSITORY,
		bugTrackerUrl: `${REPOSITORY}/issues`,
		docsUrl: `${REPOSITORY}/blob/main/docs/getting-started.md`,
		releaseNotes: `${REPOSITORY}/releases/tag/v${version}`,
		iconUrl: 'https://raw.githubusercontent.com/fatlard1993/ender-launcher/main/assets/ender.png',
		licenseUrl: `${REPOSITORY}/blob/main/LICENSE`,
		requireLicenseAcceptance: 'false',
		tags: 'minecraft launcher mods modpacks fabric neoforge',
		summary: 'A Minecraft launcher built around the people who make mods',
		description:
			'Instances, mods, modpacks and servers for Minecraft, from the command line or a page in your browser. Mods come from where their authors publish them, GitHub releases, Modrinth or CurseForge, and players see who made each mod and how to support them.',
	};
	const nuspec = [
		'<?xml version="1.0" encoding="utf-8"?>',
		'<package xmlns="http://schemas.microsoft.com/packaging/2015/06/nuspec.xsd">',
		'  <metadata>',
		...Object.entries(fields).map(([field, value]) => `    <${field}>${value}</${field}>`),
		'  </metadata>',
		'  <files>',
		'    <file src="tools\\**" target="tools" />',
		'  </files>',
		'</package>',
		'',
	].join('\n');
	const install = [
		"$ErrorActionPreference = 'Stop'",
		'',
		'$packageArgs = @{',
		"  packageName    = 'ender'",
		"  fileType       = 'exe'",
		`  url64bit       = '${RELEASES}/v${version}/Ender-Setup.exe'`,
		`  checksum64     = '${sha}'`,
		"  checksumType64 = 'sha256'",
		"  silentArgs     = '/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP-'",
		'  validExitCodes = @(0)',
		'}',
		'',
		'Install-ChocolateyPackage @packageArgs',
		'',
	].join('\r\n');

	return { 'ender.nuspec': nuspec, 'tools/chocolateyinstall.ps1': install };
};

if (import.meta.main) {
	const [version, listing, out] = process.argv.slice(2);

	for (const [path, text] of Object.entries(chocolateyPackage(version, sumsOf(await Bun.file(listing).text())))) {
		await Bun.write(join(out, path), text);
		console.log(join(out, path));
	}
}
