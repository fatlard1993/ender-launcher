import { cp, lstat, mkdir, readdir, readFile, readlink, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';

import { info, paint, warn } from './out';
import { instanceDir, paths } from './paths';

/** What `sandbox` takes, in an instance and in ender config: auto unless a player chose otherwise. */
export const SANDBOX_SETTINGS = ['auto', 'on', 'off'];

export const DEFAULT_SANDBOX = 'auto';

export const assertSandboxSetting = (key, raw) => {
	if (!SANDBOX_SETTINGS.includes(raw)) throw new Error(`${key} is on, off or auto, not "${raw}"`);

	return raw;
};

/** The setting a launch goes by and who chose it: --no-sandbox for this launch, then the instance's, then ender config's. */
export const sandboxSettingFor = (manifest, config, { flag } = {}) => {
	if (flag === false) return { setting: 'off', by: 'for this launch, by --no-sandbox' };
	if (manifest.sandbox) {
		return {
			setting: manifest.sandbox,
			by: `for ${manifest.name} ("ender set sandbox auto -i ${manifest.name}" turns it back on)`,
		};
	}
	if (config.sandbox) {
		return { setting: config.sandbox, by: 'in ender config ("ender config sandbox auto" turns it back on)' };
	}

	return { setting: DEFAULT_SANDBOX, by: 'by default' };
};

/** What any mod in an instance can reach once the sandbox is off, as `ender set sandbox off` says it. */
export const reachableWithout = home => [
	"your browsers' saved passwords, cookies and signed-in sessions",
	"Discord's and other chat apps' logins",
	`your SSH keys (${join(home, '.ssh')}) and any cloud or git credentials in your home folder`,
	"other launchers' Minecraft accounts, and ender's own accounts.json",
	'every other file in your home folder, to read, change or delete',
];

export const sayWhatModsReach = (whose, home = homedir()) => {
	warn(`With no sandbox, any mod in ${whose} runs as you, and can read and send anywhere:`);

	for (const line of reachableWithout(home)) info(`  ${line}`);

	info(paint.dim('  ender scan still shows what each jar reaches before it is installed'));
};

/**
 * The paths a game is given: its own folder to write, and what ender keeps for it to read. The game unpacks its
 * natives into the version's natives folder at every start, so the sandbox puts a folder of the instance's own there:
 * what a mod writes into it reaches no other instance.
 */
export const gameBinds = ({ plan, instance, javaHomes = [], quickPlayLog }) => {
	const readOnly = [paths.libraries, paths.versions, paths.assets, paths.natives, paths.java, ...javaHomes];
	const writable = [instance.gameDir, join(paths.assets, 'skins')];
	const under = (path, roots) => roots.some(root => !relative(root, path).startsWith('..'));
	const files = [...(plan?.libraries ?? []).map(({ path }) => path), plan?.clientJar?.path, plan?.logging?.job.path];

	for (const file of files) if (file && !under(file, readOnly)) readOnly.push(file);

	if (quickPlayLog && !under(resolve(instance.gameDir, quickPlayLog), writable)) {
		writable.push(dirname(resolve(instance.gameDir, quickPlayLog)));
	}

	const natives =
		plan?.nativesDirectory && instance.name
			? { from: join(instanceDir(instance.name), 'natives'), to: plan.nativesDirectory }
			: undefined;

	return { readOnly, writable, ...(natives ? { natives } : {}) };
};

/** The environment a sandboxed game is started with: what it needs to draw, play sound and read the locale, and no more. */
const PASSED = new RegExp(
	`^(?:${[
		'PATH',
		'HOME',
		'USER',
		'LANG',
		'LANGUAGE',
		'LC_\\w+',
		'TZ',
		'DISPLAY',
		'WAYLAND_DISPLAY',
		'XDG_RUNTIME_DIR',
		'XDG_SESSION_TYPE',
		'XDG_CURRENT_DESKTOP',
		'PULSE_SERVER',
		'PIPEWIRE_\\w+',
		'__GL\\w*',
		'__NV\\w*',
		'__EGL\\w*',
		'MESA\\w*',
		'LIBGL\\w*',
		'DRI_PRIME',
		'VK_\\w+',
		'vblank_mode',
		'MANGOHUD\\w*',
		'ENABLE_VKBASALT',
		'LD_PRELOAD',
		'LD_LIBRARY_PATH',
		'SDL_\\w+',
	].join('|')})$`,
);

export const sandboxedEnvironment = (env, own = {}) => ({
	...Object.fromEntries(Object.entries(env).filter(([key]) => PASSED.test(key))),
	...own,
});

/** /bin, /lib and the rest: a link into /usr on a merged system, a folder of its own on an older one. */
const ROOT_LINKS = ['/bin', '/sbin', '/lib', '/lib32', '/lib64', '/libx32'];

/**
 * What of this Linux system the game needs to see: the system's own folders to read, the GPU's and the input devices'
 * nodes, and the sockets it draws and plays sound through. SDL finds a controller through udev's database in /run/udev:
 * with /dev/input alone it sees the nodes but none of them as a controller.
 */
export const linuxSystem = async ({
	env = process.env,
	home = homedir(),
	fs = { lstat, readdir, readlink, realpath },
} = {}) => {
	const links = [];
	const readOnly = ['/usr', '/etc', '/opt', '/sys', '/nix/store', '/run/udev'];

	for (const path of ROOT_LINKS) {
		const stats = await fs.lstat(path).catch(() => undefined);

		if (stats?.isSymbolicLink()) links.push([await fs.readlink(path), path]);
		else if (stats?.isDirectory()) readOnly.push(path);
	}

	// Ubuntu, Fedora and others link /etc/resolv.conf into /run, where systemd-resolved keeps it.
	const resolvConf = await fs.realpath('/etc/resolv.conf').catch(() => undefined);

	if (resolvConf && !['/etc/', '/usr/'].some(root => resolvConf.startsWith(root))) readOnly.push(dirname(resolvConf));

	const devices = [
		'/dev/dri',
		...(await fs.readdir('/dev').catch(() => [])).filter(name => /^nvidia/.test(name)).map(name => `/dev/${name}`),
		'/dev/input',
	];
	const runtimeDir = env.XDG_RUNTIME_DIR;
	const xauthority = env.XAUTHORITY ?? join(home, '.Xauthority');
	const wayland =
		env.WAYLAND_DISPLAY &&
		(isAbsolute(env.WAYLAND_DISPLAY) ? env.WAYLAND_DISPLAY : runtimeDir && join(runtimeDir, env.WAYLAND_DISPLAY));
	const sockets = [
		'/tmp/.X11-unix',
		env.DISPLAY ? xauthority : undefined,
		wayland,
		runtimeDir && join(runtimeDir, 'pulse/native'),
		runtimeDir && join(runtimeDir, 'pipewire-0'),
	].filter(Boolean);

	return {
		links,
		readOnly,
		devices,
		runtimeDir,
		sockets,
		env: env.DISPLAY ? { XAUTHORITY: xauthority } : {},
	};
};

/**
 * bubblewrap's arguments, up to the command: a new root holding only the system's folders, the display and sound
 * sockets, what ender keeps for the game to read and the game's own folder to write. The rest of the home folder is
 * an empty one that is gone when the game closes. Network is shared, for servers, skins and sign in; every other
 * namespace is the game's own, so it sees no other process and no other process's files through /proc.
 */
export const bubblewrapArguments = ({ system, binds, home, gameDir }) => [
	'--unshare-all',
	'--share-net',
	'--die-with-parent',
	'--new-session',
	...system.links.flatMap(([target, path]) => ['--symlink', target, path]),
	...system.readOnly.flatMap(path => ['--ro-bind-try', path, path]),
	'--proc',
	'/proc',
	'--dev',
	'/dev',
	...system.devices.flatMap(path => ['--dev-bind-try', path, path]),
	'--tmpfs',
	'/tmp',
	...(home && home !== '/' ? ['--tmpfs', home] : []),
	...(system.runtimeDir ? ['--perms', '0700', '--dir', system.runtimeDir] : []),
	...system.sockets.flatMap(path => ['--ro-bind-try', path, path]),
	...binds.readOnly.flatMap(path => ['--ro-bind-try', path, path]),
	...binds.writable.flatMap(path => ['--bind', path, path]),
	...(binds.natives ? ['--bind', binds.natives.from, binds.natives.to] : []),
	'--chdir',
	gameDir,
];

const quoted = path => JSON.stringify(path);

/**
 * A sandbox-exec profile with the same intent: everything is allowed but the home folder, of which the game reads only
 * what ender keeps for it and writes only its own folder.
 */
export const macProfile = ({ binds, home }) =>
	[
		'(version 1)',
		'(allow default)',
		`(deny file-read* file-write* (subpath ${quoted(home)}))`,
		`(allow file-read-metadata (literal ${quoted(home)}))`,
		...binds.readOnly.map(path => `(allow file-read* (subpath ${quoted(path)}))`),
		...[...binds.writable, binds.natives?.to]
			.filter(Boolean)
			.map(path => `(allow file-read* file-write* (subpath ${quoted(path)}))`),
	].join('\n');

/** Which package holds bubblewrap on this system, as its package manager is asked for it. */
export const installHint = osRelease => {
	const ids = `${/^ID=(.*)$/m.exec(osRelease)?.[1] ?? ''} ${/^ID_LIKE=(.*)$/m.exec(osRelease)?.[1] ?? ''}`.replaceAll(
		'"',
		'',
	);

	if (/\b(?:debian|ubuntu)\b/.test(ids)) return '"sudo apt install bubblewrap" installs it';
	if (/\b(?:fedora|rhel|centos)\b/.test(ids)) return '"sudo dnf install bubblewrap" installs it';
	if (/\barch\b/.test(ids)) return '"sudo pacman -S bubblewrap" installs it';
	if (/\b(?:suse|opensuse)\b/.test(ids)) return '"sudo zypper install bubblewrap" installs it';
	if (/\balpine\b/.test(ids)) return '"sudo apk add bubblewrap" installs it';

	return "your distribution's bubblewrap package installs it";
};

/** Starts `true` in the sandbox the game would get, which is how a system that cannot make one says so before the game. */
export const probeBubblewrap = async (bwrap, args) => {
	const child = Bun.spawn([bwrap, ...args, '--', 'true'], { stdout: 'ignore', stderr: 'pipe' });
	const [code, stderr] = await Promise.all([child.exited, new Response(child.stderr).text()]);

	return code === 0 ? undefined : stderr.trim().split('\n')[0] || `bwrap exited ${code}`;
};

/** Why auto leaves a Mac without a sandbox: the profile has not been seen to reach the title screen on one. */
export const MAC_UNTRIED =
	'the macOS sandbox is not yet proven to start the game, so only "ender set sandbox on" uses it';

/** Where this system can sandbox the game, by what; and when it cannot, why, as the launch line says it. */
export const sandboxHere = async ({
	platform = process.platform,
	which = Bun.which,
	osRelease = () => readFile('/etc/os-release', 'utf8').catch(() => ''),
} = {}) => {
	if (platform === 'linux') {
		const bwrap = which('bwrap');

		if (bwrap) return { kind: 'bubblewrap', path: bwrap };

		return { unavailable: `bubblewrap is not installed; ${installHint(await osRelease())}` };
	}

	if (platform === 'darwin') {
		const path = which('sandbox-exec') ?? '/usr/bin/sandbox-exec';

		if (await Bun.file(path).exists()) return { kind: 'sandbox-exec', path };

		return { unavailable: 'this Mac has no sandbox-exec' };
	}

	if (platform === 'win32') {
		return {
			unavailable: 'ender has no sandbox on Windows yet: an AppContainer needs a helper program ender does not have',
		};
	}

	return { unavailable: `ender has no sandbox on ${platform}` };
};

/**
 * The command the game runs as, sandboxed where its setting and the system allow, and the one line saying so. A
 * setting of on with no sandbox to be had throws rather than launch the game without one.
 */
export const contain = async ({
	name,
	command,
	env = process.env,
	own = {},
	binds,
	setting = DEFAULT_SANDBOX,
	by = 'by default',
	home = homedir(),
	gameDir,
	find = sandboxHere,
	system = linuxSystem,
	probe = probeBubblewrap,
}) => {
	const asItIs = line => ({ command, env: { ...env, ...own }, sandboxed: false, line });

	if (setting === 'off') return asItIs(`Not sandboxed: turned off ${by}`);

	const found = await find();
	let unavailable = found.unavailable;

	if (found.kind === 'bubblewrap') {
		const linux = await system({ env, home });
		const args = bubblewrapArguments({ system: linux, binds, home, gameDir });
		const refused = await probe(found.path, args);

		if (!refused) {
			return {
				command: [found.path, ...args, '--', ...command],
				env: sandboxedEnvironment(env, { ...linux.env, ...own }),
				sandboxed: true,
				line: `Sandboxed by bubblewrap: its mods write only to ${gameDir}, and the rest of your home folder is hidden from them`,
			};
		}

		unavailable = `bubblewrap could not make a sandbox here: ${refused}`;
	}

	if (found.kind === 'sandbox-exec') {
		if (setting === 'on') {
			return {
				command: [found.path, '-p', macProfile({ binds, home }), ...command],
				env: { ...env, ...own },
				sandboxed: true,
				line: `Sandboxed by sandbox-exec: its mods write only to ${gameDir}, and the rest of your home folder is hidden from them`,
			};
		}

		unavailable = MAC_UNTRIED;
	}

	if (setting === 'on') {
		throw new Error(
			`${name} launches only in a sandbox, and ${unavailable}. "ender set sandbox auto" launches it without one where there is none.`,
		);
	}

	return asItIs(`Not sandboxed: ${unavailable}`);
};

/**
 * Makes the folders a sandbox binds, so a fresh install's first launch has them, and gives the instance's natives
 * folder what ender unpacked for the version, which older versions load as it is.
 */
export const prepareBinds = async binds => {
	await Promise.all(binds.writable.map(path => mkdir(path, { recursive: true })));

	if (binds.natives) {
		await mkdir(binds.natives.to, { recursive: true });
		await cp(binds.natives.to, binds.natives.from, { recursive: true, force: true });
	}
};
