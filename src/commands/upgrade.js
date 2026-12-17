import { chmod, rename, rm } from 'node:fs/promises';

import { version } from '../../package.json';
import { fetchWithRetry, userAgent } from '../download';
import { done, step, warn } from '../out';

const LATEST = 'https://api.github.com/repos/fatlard1993/ender-launcher/releases/latest';

const SYSTEMS = { linux: 'linux', darwin: 'darwin', win32: 'windows' };

/** The release file built for this machine, as the release workflow names them. */
export const binaryFor = (platform = process.platform, arch = process.arch) => {
	const system = SYSTEMS[platform];

	if (!system || !['x64', 'arm64'].includes(arch) || (system === 'windows' && arch !== 'x64'))
		throw new Error(`There is no ender build for ${platform} on ${arch}`);

	return `ender-${system}-${arch}${system === 'windows' ? '.exe' : ''}`;
};

/** Whether this is a compiled ender, which carries its code inside it, rather than a checkout run by Bun. */
export const isCompiled = (main = Bun.main) => main.startsWith('/$bunfs/') || main.includes('~BUN');

/**
 * Where each package manager keeps the binaries it installs, which only it should replace: by the path, with
 * Windows' backslashes as slashes and in lower case, as its folders are named in any case there.
 */
const KEEPERS = {
	brew: path => path.includes('/cellar/'),
	scoop: path => path.includes('/scoop/apps/'),
	winget: path => path.includes('/winget/packages/') || path.includes('/winget/links/'),
	choco: path => path.includes('/chocolatey/lib/'),
	nix: path => path.startsWith('/nix/store/'),
	mise: path => path.includes('/mise/installs/'),
	package: path => path.startsWith('/usr/bin/'),
};

/** The package manager keeping this binary, by the name KEPT_BY gives it; undefined for one ender keeps itself. */
export const keeperOf = (path = process.execPath) => {
	const plain = path.replaceAll('\\', '/').toLowerCase();

	return Object.keys(KEEPERS).find(who => KEEPERS[who](plain));
};

/** What brings up to date an ender that something other than itself replaces, by who that is. */
export const KEPT_BY = {
	brew: 'Homebrew installed this ender; brew upgrade ender brings it up to date',
	scoop: 'Scoop installed this ender; scoop update ender brings it up to date',
	winget: 'winget installed this ender; winget upgrade fatlard1993.Ender brings it up to date',
	choco: 'Chocolatey installed this ender; choco upgrade ender brings it up to date',
	nix: 'Nix installed this ender; the Nix profile or configuration that installed it brings it up to date',
	mise: 'mise installed this ender; mise upgrade brings it up to date',
	package:
		'A system package installed this ender in /usr/bin; the package manager that installed it brings it up to date',
	checkout: 'This ender runs from a checkout; git pull brings it up to date',
};

/** Who brings this ender up to date: git for a checkout, a package manager for one it keeps, otherwise ender itself. */
export const whoUpgrades = ({ compiled = isCompiled(), path = process.execPath } = {}) => {
	if (!compiled) return 'checkout';

	return keeperOf(path) ?? 'self';
};

/** The app bundle this binary is the executable of, as a disk image installs it; undefined outside one. */
export const appBundleOf = (path = process.execPath) => path.match(/^(.*\.app)\/Contents\/MacOS\/[^/]+$/)?.[1];

/** The newest release as GitHub lists it: its tag and the files it carries. */
export const latestRelease = async () => {
	const release = await (await fetchWithRetry(LATEST, { headers: { 'user-agent': userAgent } })).json();

	if (typeof release.tag_name !== 'string')
		throw new Error(`GitHub did not list ender's newest release: ${release.message ?? 'no tag'}`);

	return { version: release.tag_name.replace(/^v/, ''), assets: release.assets };
};

/**
 * A bundle's executable replaced is a bundle whose seal no longer matches, which macOS may refuse to open; codesign
 * ships with macOS, so the bundle is sealed again ad hoc, as the release signed it.
 */
const resealApp = async app => {
	const sealed = Bun.spawn(['codesign', '--force', '--deep', '--sign', '-', app], { stdout: 'ignore', stderr: 'pipe' });
	const said = await new Response(sealed.stderr).text();

	if ((await sealed.exited) !== 0) {
		warn(`${app} was upgraded but not sealed again (${said.trim()}); if macOS will not open it, download Ender again`);
	}
};

const sha256 = bytes => new Bun.CryptoHasher('sha256').update(bytes).digest('hex');

/**
 * Replace this ender with the newest release's, checked against the sha256 the release lists. A running binary can be
 * renamed over everywhere but Windows, which can only have it moved aside first.
 */
export const upgrade = async (
	{ flags },
	{ compiled = isCompiled(), execPath = process.execPath, platform = process.platform, arch = process.arch } = {},
) => {
	if (!compiled) {
		throw new Error(
			'This ender runs from a checkout, which git pull brings up to date; upgrade replaces a released binary',
		);
	}

	const keeper = keeperOf(execPath);

	if (keeper) throw new Error(KEPT_BY[keeper]);

	const app = appBundleOf(execPath);

	if (app?.includes('/AppTranslocation/')) {
		throw new Error(
			'Ender is running from the read-only copy macOS made when it was first opened; drag Ender into Applications, open it from there, and upgrade again',
		);
	}

	const release = await latestRelease();
	const latest = release.version;

	if (latest === version && !flags.force) {
		done(`ender ${version} is the newest release`);

		return 0;
	}

	const binary = binaryFor(platform, arch);
	const asset = name => release.assets.find(found => found.name === name)?.browser_download_url;

	if (!asset(binary) || !asset('SHA256SUMS')) throw new Error(`ender ${latest} has no ${binary} to upgrade to`);

	step(`Downloading ender ${latest}`);

	const bytes = new Uint8Array(await (await fetchWithRetry(asset(binary))).arrayBuffer());
	const sums = await (await fetchWithRetry(asset('SHA256SUMS'))).text();
	const expected = sums
		.split('\n')
		.find(line => line.trim().endsWith(` ${binary}`))
		?.split(/\s+/)[0];

	if (expected !== sha256(bytes))
		throw new Error(`${binary} is not the file ender ${latest} lists; nothing was changed`);

	const current = execPath;
	const incoming = `${current}.new`;

	await Bun.write(incoming, bytes);
	await chmod(incoming, 0o755);

	if (platform === 'win32') {
		await rm(`${current}.old`, { force: true });
		await rename(current, `${current}.old`);
	}

	await rename(incoming, current);

	if (app) await resealApp(app);

	done(`Upgraded ender from ${version} to ${latest}`);

	return 0;
};
