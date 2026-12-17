import { sumsOf } from './formula';

const RELEASES = 'https://github.com/fatlard1993/ender-launcher/releases/download';

const EXE = 'ender-windows-x64.exe';

/**
 * The Scoop manifest for a release: the Windows binary, checked by its sha256 and installed as ender.exe, a Start menu
 * entry that opens ender web as the installer's does, and Scoop's own way to find the next release.
 */
export const scoopManifest = (version, sums) => {
	const hash = sums.get(EXE);

	if (!hash) throw new Error(`No sha256 for ${EXE}`);

	return {
		version,
		description: 'A Minecraft launcher built around the people who make mods',
		homepage: 'https://github.com/fatlard1993/ender-launcher',
		license: 'MIT',
		architecture: { '64bit': { url: `${RELEASES}/v${version}/${EXE}#/ender.exe`, hash } },
		bin: 'ender.exe',
		shortcuts: [['ender.exe', 'Ender', 'web --until-idle']],
		checkver: 'github',
		autoupdate: {
			architecture: { '64bit': { url: `${RELEASES}/v$version/${EXE}#/ender.exe` } },
			hash: { url: `${RELEASES}/v$version/SHA256SUMS`, regex: `$sha256\\s+${EXE}` },
		},
	};
};

if (import.meta.main) {
	const [version, listing] = process.argv.slice(2);

	process.stdout.write(
		`${JSON.stringify(scoopManifest(version, sumsOf(await Bun.file(listing).text())), undefined, '\t')}\n`,
	);
}
