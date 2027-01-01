import { join } from 'node:path';

import { sumsOf } from './formula';

const REPOSITORY = 'https://github.com/fatlard1993/ender-launcher';

const RELEASES = `${REPOSITORY}/releases/download`;

export const PRIVACY_POLICY = 'docs/privacy.md';

/** As installer/ender.iss names it: winget matches what it installed to what Windows lists by these. */
export const IDENTITY = {
	id: 'fatlard1993.Ender',
	name: 'Ender',
	publisher: 'fatlard1993',
	productCode: '{400B101E-2285-4431-87C6-A1195A863C3C}_is1',
};

const MANIFEST_VERSION = '1.28.0';

/** A manifest as winget-pkgs keeps one: the schema it is written to, for editors, then its fields. */
const yaml = fields =>
	`# yaml-language-server: $schema=https://aka.ms/winget-manifest.${fields.ManifestType}.${MANIFEST_VERSION}.schema.json\n\n${Bun.YAML.stringify(fields, null, 2).replaceAll(/ +$/gm, '')}\n`;

/**
 * winget's three manifests for a release, by the path each takes in microsoft/winget-pkgs: the Inno installer, which
 * installs for the user alone and puts ender on its PATH, checked by its sha256. ender updates itself where that
 * installer puts it, so winget upgrades it only when asked by name.
 */
export const wingetManifests = (version, sums) => {
	const sha = sums.get('Ender-Setup.exe');

	if (!sha) throw new Error('No sha256 for Ender-Setup.exe');

	const head = { PackageIdentifier: IDENTITY.id, PackageVersion: version };
	const folder = `manifests/f/fatlard1993/Ender/${version}`;

	return {
		[`${folder}/${IDENTITY.id}.installer.yaml`]: yaml({
			...head,
			InstallerType: 'inno',
			Scope: 'user',
			InstallModes: ['silent', 'silentWithProgress'],
			UpgradeBehavior: 'install',
			RequireExplicitUpgrade: true,
			Commands: ['ender'],
			AppsAndFeaturesEntries: [{ ProductCode: IDENTITY.productCode }],
			Installers: [
				{
					Architecture: 'x64',
					InstallerUrl: `${RELEASES}/v${version}/Ender-Setup.exe`,
					InstallerSha256: sha.toUpperCase(),
				},
			],
			ManifestType: 'installer',
			ManifestVersion: MANIFEST_VERSION,
		}),
		[`${folder}/${IDENTITY.id}.locale.en-US.yaml`]: yaml({
			...head,
			PackageLocale: 'en-US',
			Publisher: IDENTITY.publisher,
			PublisherUrl: 'https://github.com/fatlard1993',
			PrivacyUrl: `${REPOSITORY}/blob/main/${PRIVACY_POLICY}`,
			PackageName: IDENTITY.name,
			PackageUrl: 'https://github.com/fatlard1993/ender-launcher',
			License: 'MIT',
			LicenseUrl: 'https://github.com/fatlard1993/ender-launcher/blob/main/LICENSE',
			ShortDescription: 'A Minecraft launcher built around the people who make mods',
			Description:
				'Instances, mods, modpacks and servers for Minecraft, from the command line or a page in your browser. Mods come from where their authors publish them, GitHub releases, Modrinth or CurseForge, and players see who made each mod and how to support them.',
			Moniker: 'ender',
			Tags: ['minecraft', 'launcher', 'mods', 'modpacks', 'fabric', 'neoforge'],
			ReleaseNotesUrl: `https://github.com/fatlard1993/ender-launcher/releases/tag/v${version}`,
			ManifestType: 'defaultLocale',
			ManifestVersion: MANIFEST_VERSION,
		}),
		[`${folder}/${IDENTITY.id}.yaml`]: yaml({
			...head,
			DefaultLocale: 'en-US',
			ManifestType: 'version',
			ManifestVersion: MANIFEST_VERSION,
		}),
	};
};

if (import.meta.main) {
	const [version, listing, out] = process.argv.slice(2);

	for (const [path, text] of Object.entries(wingetManifests(version, sumsOf(await Bun.file(listing).text())))) {
		await Bun.write(join(out, path), text);
		console.log(join(out, path));
	}
}
