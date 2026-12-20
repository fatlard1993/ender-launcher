import { desktopEntry, linkEntry } from '../src/desktop';

/** The Linux binaries a .deb and .rpm carry, by the architecture nfpm names, which it renames for each packager. */
export const ARCHES = { amd64: 'linux-x64', arm64: 'linux-arm64' };

const ICON = 'ender-launcher';

/** The app menu's entry and the ender:// handler, as `ender desktop` writes them for one user, for every user. */
export const desktopFiles = () => ({
	'ender-launcher.desktop': desktopEntry(['/usr/bin/ender'], ICON),
	'ender-launcher-links.desktop': linkEntry(['/usr/bin/ender'], ICON),
});

/**
 * nfpm's configuration for one architecture's .deb and .rpm, as JSON, which nfpm reads as the YAML it is: the binary
 * as /usr/bin/ender, the menu entry, link handler and icon, and the license where each packager's distributions look
 * for it. `dist` holds the release's binaries and `staged` the desktop files desktopFiles names.
 */
export const nfpmConfig = ({ version, arch, dist, staged, repository }) => {
	const target = ARCHES[arch];

	if (!target) throw new Error(`No Linux binary for ${arch}`);

	return {
		name: 'ender',
		arch,
		platform: 'linux',
		version,
		release: '1',
		section: 'games',
		maintainer: 'fatlard1993 <fatlard1993@users.noreply.github.com>',
		description: 'A Minecraft launcher built around the people who make mods',
		homepage: 'https://github.com/fatlard1993/ender-launcher',
		license: 'MIT',
		recommends: ['bubblewrap'],
		contents: [
			{ src: `${dist}/ender-${target}`, dst: '/usr/bin/ender', file_info: { mode: 0o755 } },
			...Object.keys(desktopFiles()).map(name => ({
				src: `${staged}/${name}`,
				dst: `/usr/share/applications/${name}`,
				file_info: { mode: 0o644 },
			})),
			{
				src: `${repository}/assets/ender.png`,
				dst: `/usr/share/icons/hicolor/512x512/apps/${ICON}.png`,
				file_info: { mode: 0o644 },
			},
			{
				src: `${repository}/LICENSE`,
				dst: '/usr/share/doc/ender/copyright',
				packager: 'deb',
				file_info: { mode: 0o644 },
			},
			{
				src: `${repository}/LICENSE`,
				dst: '/usr/share/licenses/ender/LICENSE',
				packager: 'rpm',
				type: 'license',
				file_info: { mode: 0o644 },
			},
		],
	};
};

if (import.meta.main) {
	const [version, dist, out] = process.argv.slice(2);
	const staged = `${out}/desktop`;

	for (const [name, text] of Object.entries(desktopFiles())) await Bun.write(`${staged}/${name}`, text);
	for (const arch of Object.keys(ARCHES)) {
		const config = nfpmConfig({ version, arch, dist, staged, repository: process.cwd() });

		await Bun.write(`${out}/nfpm-${arch}.yaml`, JSON.stringify(config, null, '\t'));
	}
}
