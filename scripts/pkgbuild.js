import { sumsOf } from './formula';

const REPOSITORY = 'https://github.com/fatlard1993/ender-launcher';

/** The binaries the AUR package installs, by the architecture pacman names. */
const ARCHES = { x86_64: 'linux-x64', aarch64: 'linux-arm64' };

const DESCRIPTION = 'A Minecraft launcher built around the people who make mods';

const binaryOf = (version, sums, arch) => {
	const name = `ender-${ARCHES[arch]}`;
	const sum = sums.get(name);

	if (!sum) throw new Error(`No sha256 for ${name}`);

	return { file: `ender-${version}-${arch}`, url: `${REPOSITORY}/releases/download/v${version}/${name}`, sum };
};

/**
 * The AUR's ender-bin for a release: PKGBUILD and the .SRCINFO the AUR reads in its place, each binary checked by its
 * sha256 and installed as /usr/bin/ender, with the license MIT has it carry. `licenseSum` is the sha256 of LICENSE at
 * the release's tag.
 */
export const aurPackage = (version, sums, licenseSum) => {
	const binaries = Object.fromEntries(Object.keys(ARCHES).map(arch => [arch, binaryOf(version, sums, arch)]));
	const license = {
		file: `LICENSE-${version}`,
		url: `https://raw.githubusercontent.com/fatlard1993/ender-launcher/v${version}/LICENSE`,
	};
	const arches = Object.keys(ARCHES);

	const pkgbuild = `pkgname=ender-bin
pkgver=${version}
pkgrel=1
pkgdesc="${DESCRIPTION}"
arch=(${arches.map(arch => `'${arch}'`).join(' ')})
url="${REPOSITORY}"
license=('MIT')
provides=('ender')
conflicts=('ender')
options=('!strip' '!debug')
source=("${license.file}::${license.url}")
sha256sums=('${licenseSum}')
${arches
	.map(
		arch =>
			`source_${arch}=("${binaries[arch].file}::${binaries[arch].url}")\nsha256sums_${arch}=('${binaries[arch].sum}')`,
	)
	.join('\n')}

package() {
	install -D -m755 "ender-\${pkgver}-\${CARCH}" "\${pkgdir}/usr/bin/ender"
	install -D -m644 "LICENSE-\${pkgver}" "\${pkgdir}/usr/share/licenses/\${pkgname}/LICENSE"
}
`;

	const srcinfo = `pkgbase = ender-bin
	pkgdesc = ${DESCRIPTION}
	pkgver = ${version}
	pkgrel = 1
	url = ${REPOSITORY}
${arches.map(arch => `\tarch = ${arch}`).join('\n')}
	license = MIT
	provides = ender
	conflicts = ender
	options = !strip
	options = !debug
	source = ${license.file}::${license.url}
	sha256sums = ${licenseSum}
${arches
	.map(
		arch =>
			`\tsource_${arch} = ${binaries[arch].file}::${binaries[arch].url}\n\tsha256sums_${arch} = ${binaries[arch].sum}`,
	)
	.join('\n')}

pkgname = ender-bin
`;

	return { pkgbuild, srcinfo };
};

if (import.meta.main) {
	const [version, listing, licensePath, out] = process.argv.slice(2);
	const licenseSum = new Bun.CryptoHasher('sha256').update(await Bun.file(licensePath).bytes()).digest('hex');
	const { pkgbuild, srcinfo } = aurPackage(version, sumsOf(await Bun.file(listing).text()), licenseSum);

	await Bun.write(`${out}/PKGBUILD`, pkgbuild);
	await Bun.write(`${out}/.SRCINFO`, srcinfo);
}
