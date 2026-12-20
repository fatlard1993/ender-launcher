import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';

import { keyFile } from '../src/commands/web';
import { gameEnv, javaHomesOf } from '../src/launch';
import { paths } from '../src/paths';
import {
	bubblewrapArguments,
	contain,
	gameBinds,
	installHint,
	linuxSystem,
	macProfile,
	MAC_UNTRIED,
	probeBubblewrap,
	reachableWithout,
	sandboxedEnvironment,
	sandboxHere,
	sandboxSettingFor,
} from '../src/sandbox';

let home;
let previous;

beforeEach(async () => {
	home = await realpath(await mkdtemp(join(tmpdir(), 'ender-sandbox-')));
	previous = process.env.ENDER_HOME;
	process.env.ENDER_HOME = join(home, '.local/share/ender-launcher');
});

afterEach(async () => {
	if (previous === undefined) delete process.env.ENDER_HOME;
	else process.env.ENDER_HOME = previous;

	await rm(home, { recursive: true, force: true });
});

const system = {
	links: [['usr/lib', '/lib']],
	readOnly: ['/usr', '/etc'],
	devices: ['/dev/dri'],
	runtimeDir: '/run/user/1000',
	sockets: ['/tmp/.X11-unix', '/run/user/1000/pulse/native'],
	env: {},
};

/** Each `flag source destination` triple in bubblewrap's arguments, as `flag path`. */
const bindsIn = args =>
	args.flatMap((arg, at) => (/^--(?:ro-|dev-)?bind(?:-try)?$/.test(arg) ? [`${arg} ${args[at + 1]}`] : []));

describe.skipIf(process.platform === 'win32')("bubblewrap's arguments", () => {
	const gameDir = () => join(home, 'game');
	const args = () =>
		bubblewrapArguments({
			system,
			binds: gameBinds({ instance: { gameDir: gameDir() } }),
			home,
			gameDir: gameDir(),
		});

	test('let the game write only its own folder and the skins it caches', () => {
		const writable = bindsIn(args()).filter(bind => bind.startsWith('--bind '));

		expect(writable).toEqual([`--bind ${gameDir()}`, `--bind ${join(paths.assets, 'skins')}`]);
	});

	test("never show it ender web's key, which is all that keeps a mod on the network from driving ender web", () => {
		const { readOnly, writable } = gameBinds({ instance: { gameDir: gameDir() } });
		const shows = path => [...readOnly, ...writable].some(bound => path === bound || path.startsWith(`${bound}/`));

		expect(shows(keyFile(7460))).toBe(false);
		expect(shows(join(gameDir(), 'web-7460.key'))).toBe(true);
	});

	test("give it ender's libraries, versions, assets, natives and Java to read", () => {
		const binds = bindsIn(args());

		for (const path of [paths.libraries, paths.versions, paths.assets, paths.natives, paths.java]) {
			expect(binds).toContain(`--ro-bind-try ${path}`);
		}
	});

	test("bind nothing else of the home folder, which is an empty one of the sandbox's own", () => {
		const list = args();
		const binds = bindsIn(list);
		const allowed = [gameDir(), paths.libraries, paths.versions, paths.assets, paths.natives, paths.java];

		expect(binds.some(bind => bind.endsWith(` ${home}`))).toBe(false);
		expect(binds.some(bind => bind.includes('.ssh'))).toBe(false);
		expect(binds.some(bind => bind.includes(paths.accounts))).toBe(false);

		for (const bind of binds.filter(bind => bind.split(' ')[1].startsWith(home))) {
			expect(allowed.some(path => bind.split(' ')[1].startsWith(path))).toBe(true);
		}

		const tmpfsHome = list.findIndex((arg, at) => arg === '--tmpfs' && list[at + 1] === home);

		expect(tmpfsHome).toBeGreaterThan(-1);
		expect(tmpfsHome).toBeLessThan(list.indexOf(gameDir()));
	});

	test('share the network and nothing else, and start in the game folder', () => {
		const list = args();

		expect(list.slice(0, 2)).toEqual(['--unshare-all', '--share-net']);
		expect(list).toContain('--die-with-parent');
		expect(list.slice(-2)).toEqual(['--chdir', gameDir()]);
	});

	test("bind the system's folders read only, the GPU as devices, and /tmp after its own tmpfs", () => {
		const list = args();
		const binds = bindsIn(list);

		expect(binds).toContain('--ro-bind-try /usr');
		expect(binds).toContain('--dev-bind-try /dev/dri');
		expect(list.join(' ')).toContain('--symlink usr/lib /lib');
		expect(list.indexOf('/tmp/.X11-unix')).toBeGreaterThan(list.indexOf('/tmp'));
	});

	test('a library outside what ender keeps is bound alone, and a quick play log outside the game folder its folder', () => {
		const binds = gameBinds({
			plan: { libraries: [{ path: join(paths.libraries, 'a.jar') }, { path: '/srv/jars/b.jar' }] },
			instance: { gameDir: gameDir() },
			quickPlayLog: '/srv/logs/quick.json',
			javaHomes: ['/opt/sdk/java/current', '/opt/sdk/java/21.0-tem'],
		});

		expect(binds.readOnly).toContain('/srv/jars/b.jar');
		expect(binds.readOnly).toContain('/opt/sdk/java/current');
		expect(binds.readOnly).toContain('/opt/sdk/java/21.0-tem');
		expect(binds.readOnly).not.toContain(join(paths.libraries, 'a.jar'));
		expect(binds.writable).toContain('/srv/logs');
		expect(gameBinds({ instance: { gameDir: gameDir() }, quickPlayLog: 'quick.json' }).writable).toHaveLength(2);
	});
});

describe('the Java a sandbox shows the game', () => {
	test("is both the folder its binary is named under and the one a link like SDKMAN's current leads to", async () => {
		await mkdir(join(home, 'sdk/21.0-tem/bin'), { recursive: true });
		await writeFile(join(home, 'sdk/21.0-tem/bin/java'), '');
		await symlink(join(home, 'sdk/21.0-tem'), join(home, 'sdk/current'));

		expect(await javaHomesOf(join(home, 'sdk/current/bin/java'))).toEqual([
			join(home, 'sdk/current'),
			join(home, 'sdk/21.0-tem'),
		]);
		expect(await javaHomesOf(join(home, 'sdk/21.0-tem/bin/java'))).toEqual([join(home, 'sdk/21.0-tem')]);
	});
});

describe.skipIf(process.platform === 'win32')('what of a Linux system the sandbox shows the game', () => {
	const fakeFs = ({ links = {}, directories = [], resolv = '/etc/resolv.conf', dev = [] }) => ({
		lstat: async path => {
			if (path in links) return { isSymbolicLink: () => true, isDirectory: () => false };
			if (directories.includes(path)) return { isSymbolicLink: () => false, isDirectory: () => true };

			throw new Error('ENOENT');
		},
		readlink: async path => links[path],
		realpath: async () => resolv,
		readdir: async () => dev,
	});

	test('a merged /usr is linked, an older layout bound, and a resolv.conf in /run is bound by its folder', async () => {
		const found = await linuxSystem({
			env: {},
			home,
			fs: fakeFs({
				links: { '/lib': 'usr/lib', '/bin': 'usr/bin' },
				directories: ['/lib64'],
				resolv: '/run/systemd/resolve/stub-resolv.conf',
			}),
		});

		expect(found.links).toEqual([
			['usr/bin', '/bin'],
			['usr/lib', '/lib'],
		]);
		expect(found.readOnly).toContain('/lib64');
		expect(found.readOnly).toContain('/run/systemd/resolve');
	});

	test("NVIDIA's device nodes are bound beside /dev/dri", async () => {
		const found = await linuxSystem({ env: {}, home, fs: fakeFs({ dev: ['null', 'nvidia0', 'nvidiactl'] }) });

		expect(found.devices).toEqual(['/dev/dri', '/dev/nvidia0', '/dev/nvidiactl', '/dev/input']);
	});

	test("a controller is reachable: the input devices, and udev's database that names them controllers", async () => {
		const found = await linuxSystem({ env: {}, home, fs: fakeFs({}) });
		const binds = bindsIn(
			bubblewrapArguments({ system: found, binds: { readOnly: [], writable: [] }, home, gameDir: home }),
		);

		expect(binds).toContain('--dev-bind-try /dev/input');
		expect(binds).toContain('--ro-bind-try /run/udev');
	});

	test('the Wayland, PulseAudio and PipeWire sockets come from the runtime folder, and X from its own', async () => {
		const found = await linuxSystem({
			env: { XDG_RUNTIME_DIR: '/run/user/1000', WAYLAND_DISPLAY: 'wayland-0', DISPLAY: ':0' },
			home,
			fs: fakeFs({}),
		});

		expect(found.sockets).toEqual([
			'/tmp/.X11-unix',
			join(home, '.Xauthority'),
			'/run/user/1000/wayland-0',
			'/run/user/1000/pulse/native',
			'/run/user/1000/pipewire-0',
		]);
		expect(found.env).toEqual({ XAUTHORITY: join(home, '.Xauthority') });
	});
});

describe("a sandboxed game's environment", () => {
	test('keeps what it draws and plays sound with, and leaves out tokens and keys', () => {
		const env = sandboxedEnvironment(
			{
				DISPLAY: ':0',
				LANG: 'en_US.UTF-8',
				__GL_THREADED_OPTIMIZATIONS: '1',
				GITHUB_TOKEN: 'secret',
				AWS_SECRET_ACCESS_KEY: 'secret',
				SSH_AUTH_SOCK: '/run/user/1000/ssh',
				JAVA_TOOL_OPTIONS: '-javaagent:/x.jar',
			},
			{ MY_SETTING: 'from the instance' },
		);

		expect(env).toEqual({
			DISPLAY: ':0',
			LANG: 'en_US.UTF-8',
			__GL_THREADED_OPTIMIZATIONS: '1',
			MY_SETTING: 'from the instance',
		});
	});
});

describe('the sandbox setting', () => {
	test('--no-sandbox, then the instance, then ender config, then auto', () => {
		const manifest = { name: 'pack', sandbox: 'on' };

		expect(sandboxSettingFor(manifest, { sandbox: 'off' }, { flag: false }).setting).toBe('off');
		expect(sandboxSettingFor(manifest, { sandbox: 'off' }).setting).toBe('on');
		expect(sandboxSettingFor({ name: 'pack' }, { sandbox: 'off' }).setting).toBe('off');
		expect(sandboxSettingFor({ name: 'pack' }, {})).toEqual({ setting: 'auto', by: 'by default' });
	});

	test('turned off for an instance, it says the command that turns auto back on for that instance', () => {
		expect(sandboxSettingFor({ name: 'survival', sandbox: 'off' }, {})).toEqual({
			setting: 'off',
			by: 'for survival ("ender set sandbox auto -i survival" turns it back on)',
		});
	});

	test('turned off, it names what a mod could then reach', () => {
		const lines = reachableWithout(join('/home', 'player')).join('\n');

		expect(lines).toContain(join('/home', 'player', '.ssh'));
		expect(lines).toContain('browsers');
		expect(lines).toContain('accounts.json');
	});
});

describe('a launch', () => {
	const linux = async () => system;
	const base = () => ({
		name: 'pack',
		command: ['java', '-jar', 'game.jar'],
		env: { DISPLAY: ':0', GITHUB_TOKEN: 'secret' },
		own: { MY_SETTING: '1' },
		binds: gameBinds({ instance: { gameDir: join(home, 'game') } }),
		home,
		gameDir: join(home, 'game'),
		system: linux,
		probe: async () => undefined,
	});
	const bubblewrap = async () => ({ kind: 'bubblewrap', path: '/usr/bin/bwrap' });
	const missing = async () => ({
		unavailable: 'bubblewrap is not installed; "sudo apt install bubblewrap" installs it',
	});

	test('runs java inside bubblewrap where it is installed, and says so', async () => {
		const contained = await contain({ ...base(), find: bubblewrap });

		expect(contained.sandboxed).toBe(true);
		expect(contained.command[0]).toBe('/usr/bin/bwrap');
		expect(contained.command.slice(-4)).toEqual(['--', 'java', '-jar', 'game.jar']);
		expect(contained.env).toEqual({ DISPLAY: ':0', MY_SETTING: '1' });
		expect(contained.line).toStartWith('Sandboxed by bubblewrap: its mods write only to');
	});

	test("leaves ender's tokens out of the game's environment, sandboxed or not, and keeps the instance's own", async () => {
		const env = gameEnv({ DISPLAY: ':0', GITHUB_TOKEN: 'secret', CF_API_KEY: 'secret', EDITOR: 'vi' });

		for (const setting of ['auto', 'off']) {
			const contained = await contain({ ...base(), env, find: bubblewrap, setting });

			expect(contained.env.GITHUB_TOKEN).toBeUndefined();
			expect(contained.env.CF_API_KEY).toBeUndefined();
			expect(contained.env.MY_SETTING).toBe('1');
			expect(contained.env.EDITOR).toBe(setting === 'off' ? 'vi' : undefined);
		}
	});

	test('turned off, runs java as it is and says who turned it off', async () => {
		const contained = await contain({ ...base(), find: bubblewrap, setting: 'off', by: 'for pack' });

		expect(contained.command).toEqual(['java', '-jar', 'game.jar']);
		expect(contained.line).toBe('Not sandboxed: turned off for pack');
	});

	test('on auto with no bubblewrap, launches without and says how to install it', async () => {
		const contained = await contain({ ...base(), find: missing });

		expect(contained.sandboxed).toBe(false);
		expect(contained.line).toBe(
			'Not sandboxed: bubblewrap is not installed; "sudo apt install bubblewrap" installs it',
		);
	});

	test('set on with no bubblewrap, does not launch', async () => {
		await expect(contain({ ...base(), find: missing, setting: 'on' })).rejects.toThrow(
			'pack launches only in a sandbox, and bubblewrap is not installed',
		);
	});

	test('where bubblewrap cannot make a sandbox, says what it answered, and launches only on auto', async () => {
		const refusing = {
			...base(),
			find: bubblewrap,
			probe: async () => 'bwrap: No permissions to create new namespace',
		};
		const contained = await contain(refusing);

		expect(contained.sandboxed).toBe(false);
		expect(contained.line).toBe(
			'Not sandboxed: bubblewrap could not make a sandbox here: bwrap: No permissions to create new namespace',
		);
		await expect(contain({ ...refusing, setting: 'on' })).rejects.toThrow('No permissions');
	});

	test('on a Mac, auto leaves the untried profile out and on uses it', async () => {
		const mac = async () => ({ kind: 'sandbox-exec', path: '/usr/bin/sandbox-exec' });

		expect((await contain({ ...base(), find: mac })).line).toBe(`Not sandboxed: ${MAC_UNTRIED}`);

		const on = await contain({ ...base(), find: mac, setting: 'on' });

		expect(on.command.slice(0, 2)).toEqual(['/usr/bin/sandbox-exec', '-p']);
		expect(on.command[2]).toContain(`(deny file-read* file-write* (subpath ${JSON.stringify(home)}))`);
		expect(on.command[2]).toContain(`(allow file-read* file-write* (subpath ${JSON.stringify(join(home, 'game'))}))`);
	});

	test('on Windows, says there is none yet rather than skip it quietly', async () => {
		const found = await sandboxHere({ platform: 'win32' });
		const contained = await contain({ ...base(), find: async () => found });

		expect(contained.line).toStartWith('Not sandboxed: ender has no sandbox on Windows yet');
	});
});

describe('where bubblewrap is missing', () => {
	test("names each distribution's package manager", () => {
		expect(installHint('ID=ubuntu\nID_LIKE=debian\n')).toBe('"sudo apt install bubblewrap" installs it');
		expect(installHint('ID=fedora\n')).toBe('"sudo dnf install bubblewrap" installs it');
		expect(installHint('ID=endeavouros\nID_LIKE=arch\n')).toBe('"sudo pacman -S bubblewrap" installs it');
		expect(installHint('ID="opensuse-tumbleweed"\nID_LIKE="opensuse suse"\n')).toBe(
			'"sudo zypper install bubblewrap" installs it',
		);
		expect(installHint('ID=gentoo\n')).toBe("your distribution's bubblewrap package installs it");
	});

	test('is found missing on Linux, with how to install it', async () => {
		const found = await sandboxHere({ platform: 'linux', which: () => null, osRelease: async () => 'ID=debian\n' });

		expect(found).toEqual({
			unavailable: 'bubblewrap is not installed; "sudo apt install bubblewrap" installs it',
		});
	});
});

describe('a macOS profile', () => {
	test('lets the game read what ender keeps for it, and denies the rest of the home folder', () => {
		const profile = macProfile({ binds: { readOnly: ['/a/libraries'], writable: ['/a/game'] }, home: '/Users/p' });

		expect(profile.split('\n')).toEqual([
			'(version 1)',
			'(allow default)',
			'(deny file-read* file-write* (subpath "/Users/p"))',
			'(allow file-read-metadata (literal "/Users/p"))',
			'(allow file-read* (subpath "/a/libraries"))',
			'(allow file-read* file-write* (subpath "/a/game"))',
		]);
	});
});

const bwrap = process.platform === 'linux' ? Bun.which('bwrap') : null;

describe.skipIf(!bwrap)('a real bubblewrap sandbox on this machine', () => {
	test('reads the game folder, and cannot read a key under ~/.ssh beside it, even where a folder it shows holds the home', async () => {
		// Outside /tmp, which the sandbox's own /tmp would hide whatever else it did.
		const shown = await realpath(await mkdtemp(join(homedir(), '.ender-sandbox-test-')));
		const player = join(shown, 'player');
		const gameDir = join(player, 'game');

		try {
			await mkdir(join(player, '.ssh'), { recursive: true });
			await mkdir(gameDir, { recursive: true });
			await writeFile(join(player, '.ssh/id_dummy'), 'not a real key');
			await writeFile(join(gameDir, 'options.txt'), 'fov:70');

			const binds = gameBinds({ instance: { gameDir } });

			await Promise.all(binds.writable.map(path => mkdir(path, { recursive: true })));

			const linux = await linuxSystem({ home: player });
			const args = bubblewrapArguments({
				system: { ...linux, readOnly: [...linux.readOnly, shown] },
				binds,
				home: player,
				gameDir,
			});

			expect(await probeBubblewrap(bwrap, args)).toBeUndefined();

			const run = async command => {
				const child = Bun.spawn([bwrap, ...args, '--', ...command], { stdout: 'pipe', stderr: 'pipe' });

				return { code: await child.exited, out: await new Response(child.stdout).text() };
			};

			expect(await run(['cat', 'options.txt'])).toEqual({ code: 0, out: 'fov:70' });
			expect((await run(['cat', join(player, '.ssh/id_dummy')])).code).not.toBe(0);
			expect((await run(['sh', '-c', `echo x > ${join(player, 'escaped')}`])).code).toBe(0);
			expect(await Bun.file(join(player, 'escaped')).exists()).toBe(false);
		} finally {
			await rm(shown, { recursive: true, force: true });
		}
	});
});
