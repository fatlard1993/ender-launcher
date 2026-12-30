import * as accountCommands from '../commands/account';
import * as crashCommands from '../commands/crash';
import * as suggestCommands from '../commands/suggest';
import { SHORT } from '../suggest';
import * as desktopCommands from '../commands/desktop';
import * as instanceCommands from '../commands/instances';
import * as keptCommands from '../commands/kept';
import * as modCommands from '../commands/mods';
import * as openCommands from '../commands/open';
import * as playCommands from '../commands/play';
import * as serveCommands from '../commands/serve';
import * as settingsCommands from '../commands/settings';
import * as shareCommands from '../commands/share';
import * as undoCommands from '../commands/undo';
import * as upgradeCommands from '../commands/upgrade';
import * as webCommands from '../commands/web';

const instanceFlag = { instance: { alias: 'i', description: 'Instance to act on' } };

const depsFlag = {
	deps: {
		type: 'boolean',
		default: true,
		description: 'Also install required dependencies',
		off: 'Install only what was named, not its dependencies',
	},
	pre: { type: 'boolean', description: 'Allow alpha and beta builds, not just releases' },
	build: {
		type: 'boolean',
		description:
			'Build mods from source: a gradle project on disk, or a repository with no built release, allowed for its build scripts as they are; a commit that changes them waits for --build again',
	},
	trust: {
		type: 'boolean',
		description:
			'Install a jar even though its code names where other programs keep logins, allowed for that jar from then on',
	},
};

export const commands = {
	ls: {
		summary: 'List instances',
		flags: {
			names: { type: 'boolean', description: 'List just the instance names, one per line' },
			json: { type: 'boolean', description: 'List the instances as JSON, for a program to read' },
		},
		run: instanceCommands.ls,
	},
	new: {
		summary: 'Create an instance, optionally with mods',
		usage: 'ender new <name> [mod...]',
		flags: {
			...depsFlag,
			minecraft: { alias: 'm', description: 'Game version, or "release" / "snapshot"' },
			loader: { alias: 'l', description: 'fabric (default), vanilla, quilt, forge, neoforge' },
			loaderVersion: { description: 'Pin the loader version' },
			gameDir: { description: 'Use an existing directory as the game directory' },
			server: { type: 'boolean', description: 'Make it a server instance' },
		},
		run: instanceCommands.create,
	},
	use: {
		summary: 'Set the active instance',
		usage: 'ender use <name>',
		run: instanceCommands.use,
	},
	info: {
		summary: 'Show an instance and its mods',
		usage: 'ender info [name]',
		flags: { ...instanceFlag, json: { type: 'boolean', description: 'Show it as JSON, for a program to read' } },
		run: instanceCommands.info_,
	},
	diff: {
		summary: 'Show how an instance differs from the pack it follows',
		usage: 'ender diff [name]',
		flags: { ...instanceFlag, json: { type: 'boolean', description: 'Show it as JSON, for a program to read' } },
		run: instanceCommands.diff,
	},
	set: {
		summary: 'Change an instance setting',
		usage: 'ender set [key] [value]',
		flags: {
			...instanceFlag,
			json: { type: 'boolean', description: 'Show the settings as JSON, for a program to read' },
		},
		run: instanceCommands.set,
	},
	bump: {
		summary: 'Move an instance and its mods to another Minecraft version, as one change ender undo takes back',
		usage: 'ender bump <minecraft-version> [--check] [--force]',
		flags: {
			...instanceFlag,
			loaderVersion: { description: 'Pin the loader instead of taking the newest' },
			check: { type: 'boolean', description: 'Only say whether every mod has a build for that version' },
			force: {
				type: 'boolean',
				description: 'Move even when some mods have no build there, setting those aside until an update finds them one',
			},
		},
		run: instanceCommands.bump,
	},
	clone: {
		summary: 'Copy an instance under a new name',
		usage: 'ender clone <source> <new-name>',
		flags: { gameDir: { description: 'Give the copy an existing directory' } },
		run: instanceCommands.clone,
	},
	delete: {
		summary: 'Delete an instance',
		usage: 'ender delete <name> [--purge] [--yes]',
		flags: {
			...instanceFlag,
			purge: { type: 'boolean', description: 'Delete the game directory too' },
			yes: { type: 'boolean', alias: 'y', description: 'Skip the confirmation' },
		},
		run: instanceCommands.remove,
	},
	kept: {
		summary: 'Game directories deleted instances left behind, worlds included',
		usage: 'ender kept [remove <folder>... | remove --all] [--yes]',
		flags: {
			names: { type: 'boolean', description: 'List just the folders, one per line' },
			all: { type: 'boolean', description: 'With remove, every kept folder' },
			yes: { type: 'boolean', alias: 'y', description: 'Skip the confirmation' },
		},
		run: keptCommands.list,
		subcommands: {
			list: { summary: 'Show each kept folder and its size', run: keptCommands.list },
			remove: { summary: 'Delete kept folders, worlds and all', run: keptCommands.remove },
		},
	},
	import: {
		summary: 'Adopt a Prism instance or a modpack',
		usage: `ender import <${instanceCommands.IMPORTABLE}>`,
		flags: {
			name: { description: 'Name it something other than the pack did' },
			gameDir: { description: 'Use an existing directory as the game directory' },
			minecraft: { alias: 'm', description: 'Game version, for an archive that names none' },
			loader: { alias: 'l', description: 'Loader, for an archive that names none' },
			server: {
				type: 'boolean',
				description: 'Make it a server instance, leaving out what the pack marks client-only',
			},
			sync: { type: 'boolean', description: 'Fetch the mods it names straight away, as ender sync does' },
		},
		run: instanceCommands.importAny,
	},
	export: {
		summary: 'Write an instance as an ender pack of what it chose, or as a Modrinth pack with --mrpack',
		usage:
			'ender export [name] [--out ender.pack.json] [--gist [--new] [--list] [--json]] [--mrpack [--out name.mrpack]]',
		flags: {
			...instanceFlag,
			out: { alias: 'o', description: 'Write it to this file instead of printing it' },
			gist: {
				type: 'boolean',
				description: 'Publish it as a secret gist, to install anywhere with ender import; again updates the same gist',
			},
			new: { type: 'boolean', description: 'With --gist, publish to a new gist rather than the one before' },
			list: { type: 'boolean', description: 'With --gist, ask the index to list it, as your GitHub account' },
			json: { type: 'boolean', description: 'With --gist, print where it went as JSON' },
			servers: { type: 'boolean', description: "Put the instance's multiplayer list in the pack" },
			mrpack: {
				type: 'boolean',
				description: 'Write a Modrinth pack (.mrpack) of what is installed, for other launchers',
			},
			'pin-loader': {
				type: 'boolean',
				description: 'Pin the loader version this instance runs, so every player gets it',
			},
			version: { description: "The pack's version, shown to whoever imports it" },
			author: { description: 'Who made the pack, shown to whoever imports it' },
		},
		run: instanceCommands.exportPack,
	},

	install: {
		summary: 'Download everything an instance needs, without launching',
		usage: 'ender install [name]',
		flags: {
			...instanceFlag,
			assets: { type: 'boolean', default: true, description: 'Include game assets', off: 'Leave the game assets out' },
		},
		run: playCommands.install,
	},
	launch: {
		summary: 'Launch an instance',
		usage: 'ender launch [name]',
		flags: {
			...instanceFlag,
			install: {
				type: 'boolean',
				default: true,
				description: 'Verify files before launching',
				off: 'Launch without verifying the files first',
			},
			assets: {
				type: 'boolean',
				default: true,
				description: 'Include game assets',
				off: 'Launch without fetching missing assets',
			},
			update: {
				type: 'boolean',
				description: "Update its mods first, and its pack's list; if that fails, launch what is installed",
			},
			reviewed: {
				type: 'boolean',
				description: 'Take the update without showing it first, for a player who reviews updates',
			},
			server: { alias: 's', description: 'Join this address as soon as the game is up' },
			world: { alias: 'w', description: 'Open this save as soon as the game is up' },
			width: { type: 'number', description: 'Window width' },
			height: { type: 'number', description: 'Window height' },
			quickPlayLog: { description: 'Where the game should write its quick play log' },
			demo: { type: 'boolean', description: 'Run the demo rather than the full game' },
			dryRun: { type: 'boolean', description: 'Print the java command instead of running it' },
			sandbox: {
				type: 'boolean',
				default: true,
				description: 'Run the game in the sandbox its setting asks for',
				off: 'Run the game this once without a sandbox, whatever its setting',
			},
		},
		run: playCommands.play,
	},
	explain: {
		summary: 'Show what would be launched and where each piece comes from',
		usage: 'ender explain [name]',
		flags: instanceFlag,
		run: playCommands.explain,
	},

	search: {
		summary: 'Search the index, Modrinth and CurseForge',
		usage: 'ender search <query>',
		flags: {
			...instanceFlag,
			source: { alias: 's', description: 'index, modrinth or curseforge' },
			minecraft: { alias: 'm', description: 'Narrow to a game version' },
			loader: { alias: 'l', description: 'Narrow to a loader' },
			limit: { type: 'number', alias: 'n', default: 8, description: 'Results per source' },
			any: { type: 'boolean', description: 'Do not narrow by the active instance' },
		},
		run: modCommands.search,
	},
	add: {
		summary: 'Add mods to an instance',
		usage: 'ender add <mod> [mod...]',
		flags: { ...instanceFlag, ...depsFlag },
		run: modCommands.add,
	},
	drop: {
		summary: 'Remove mods from an instance',
		usage: 'ender drop <mod> [mod...]',
		flags: { ...instanceFlag, ...depsFlag },
		run: modCommands.drop,
	},
	hold: {
		summary: 'Keep mods at the build they have through every update, or let them move again',
		usage: 'ender hold [mod...] [--release]',
		flags: {
			...instanceFlag,
			release: { type: 'boolean', description: 'Let an update move them again' },
			json: { type: 'boolean', description: 'Print what is held as JSON' },
		},
		run: modCommands.hold,
	},
	optional: {
		summary: 'List the mods and packs a pack offers as optional, or turn one on or off',
		usage: 'ender optional [on|off <mod> [mod...]]',
		flags: { ...instanceFlag, json: { type: 'boolean', description: 'Print them as JSON' } },
		run: modCommands.optional,
	},
	scan: {
		summary: 'Show what mods can reach and what they warn of: the network, other programs, native code, logins',
		usage: 'ender scan [jar|mod...]',
		flags: { ...instanceFlag, json: { type: 'boolean', description: 'Print the findings as JSON' } },
		run: modCommands.scan,
	},
	sync: {
		summary: 'Make the mods directory match the manifest',
		usage: 'ender sync [--instance name]',
		flags: { ...instanceFlag, ...depsFlag },
		run: modCommands.sync,
	},
	submit: {
		summary: "Ask the index to list a mod, or read a listed mod's new release, now, as your GitHub account",
		usage: 'ender submit <gh:owner/repo | cb:owner/repo | gl:group/project | link>',
		flags: { json: { type: 'boolean', description: "Print the issue's number and link as JSON" } },
		run: modCommands.submit,
	},
	support: {
		summary: "Who made an instance's mods, and how to support them",
		usage: 'ender support [--instance name]',
		flags: { ...instanceFlag, json: { type: 'boolean', description: 'Print the authors and links as JSON' } },
		run: modCommands.support,
	},
	suggest: {
		summary: 'Suggest to the index that mods you play together complement each other, as your GitHub account',
		usage: 'ender suggest [mod...] [--instance name]',
		flags: {
			...instanceFlag,
			json: { type: 'boolean', description: 'Print the mods to suggest, or the issue filed, as JSON' },
			names: { type: 'boolean', description: 'Print the mods to suggest, one key a line' },
			all: { type: 'boolean', description: `List every mod to suggest, not only the first ${SHORT}` },
			dismiss: {
				type: 'boolean',
				description: 'Say not now to the ask at the hours played, so ender web stops asking',
			},
		},
		run: suggestCommands.suggest,
	},
	crash: {
		summary: 'Why the newest launch crashed, what changed since it last worked, and what to run',
		usage: 'ender crash [name] [--share]',
		flags: {
			...instanceFlag,
			json: { type: 'boolean', description: 'Print the diagnosis as JSON, for a program to read' },
			share: {
				type: 'boolean',
				description: 'Tell the index which mod crashed, as your GitHub account, in a public issue',
			},
		},
		run: crashCommands.crash,
	},
	history: {
		summary: "Every sync that changed an instance's mods, newest first",
		usage: 'ender history [name]',
		flags: {
			...instanceFlag,
			all: { type: 'boolean', description: 'Show every sync, not only the newest 20' },
			json: { type: 'boolean', description: 'Print the history as JSON, oldest first, for a program to read' },
		},
		run: crashCommands.history,
	},
	undo: {
		summary: "Put an instance's mods back as they were before its newest change; again, and it is redone",
		usage: 'ender undo [name] [--to n] [--check]',
		flags: {
			...instanceFlag,
			to: { type: 'number', description: 'Step back this many changes at once, as ender history lists them' },
			check: { type: 'boolean', description: 'Only say what it would put back, and from where' },
			json: { type: 'boolean', description: 'Print what it undid, or would, as JSON' },
		},
		run: undoCommands.undo,
	},
	web: {
		summary: 'Browse the index in your browser and manage your instances there: make, import, update, launch, publish',
		usage: 'ender web [--port number] [--until-idle]',
		flags: {
			port: { type: 'number', description: 'Serve on this port rather than 7460' },
			open: {
				type: 'boolean',
				default: true,
				description: 'Open it in the browser',
				off: 'Print the address without opening a browser',
			},
			untilIdle: {
				type: 'boolean',
				description: 'Stop once no page has been open for a while and nothing it started is running',
			},
		},
		run: webCommands.web,
	},
	open: {
		summary:
			"Show the page of an ender:// link in ender web, as the index's Open in ender button asks; installing waits for you there",
		usage: 'ender open <ender://mod/host/owner/name | ender://pack/host/owner/name>',
		flags: {
			port: { type: 'number', description: 'The port ender web is on, or starts on, rather than 7460' },
			open: {
				type: 'boolean',
				default: true,
				description: 'Open the page in the browser',
				off: 'Print the address without opening a browser',
			},
		},
		run: openCommands.open,
	},
	share: {
		summary: 'Share a screenshot and its story on the index, for the mods it shows',
		usage: 'ender share [mod...] [--instance name]',
		flags: {
			...instanceFlag,
			print: { type: 'boolean', description: 'Print the share form address instead of opening a browser' },
		},
		run: shareCommands.share,
	},
	update: {
		summary: 'Move mods to the newest compatible build',
		usage: 'ender update [mod...] [--check]',
		flags: {
			...instanceFlag,
			...depsFlag,
			check: { type: 'boolean', description: 'Only say what an update would change, installing nothing' },
			json: { type: 'boolean', description: 'With --check, print what it would change as JSON' },
		},
		run: modCommands.update,
	},
	follow: {
		summary:
			'Have an instance follow an ender pack, a packwiz pack or a CurseForge instance, which every update then reads first',
		usage: 'ender follow <gist | gh:owner/repo | https link | pack file> [--instance name] [--keep]',
		flags: {
			...instanceFlag,
			...depsFlag,
			keep: { type: 'boolean', description: "Keep the instance's own mods beside the pack's" },
			sync: {
				type: 'boolean',
				default: true,
				description: 'Fetch what the pack names now',
				off: 'Only record the pack, for a running server: its next start with --update fetches it',
			},
		},
		run: modCommands.follow,
	},

	revision: {
		summary:
			"List the versions of the pack an instance follows, from its gist or repository, or hold one until you're ready to move on",
		usage: 'ender revision [<revision> | latest] [--instance name]',
		flags: {
			...instanceFlag,
			...depsFlag,
			json: { type: 'boolean', description: 'List the versions as JSON' },
		},
		run: modCommands.revision,
	},
	server: {
		summary: 'Server instance management',
		usage: 'ender server <provision|start|sleep|wake|notice|offline|status>',
		flags: instanceFlag,
		subcommands: {
			provision: { summary: 'Fetch or install the server for its loader', run: serveCommands.provision },
			start: {
				summary: 'Run the server in the foreground',
				flags: {
					...instanceFlag,
					update: {
						type: 'boolean',
						description: "Update its mods first, and its pack's list; if that fails, start what is installed",
					},
					reviewed: {
						type: 'boolean',
						description: 'Take the update without showing it first, for a player who reviews updates',
					},
				},
				run: serveCommands.start,
			},
			sleep: {
				summary: 'Put a running server to sleep now, rather than once it has been empty for sleepAfter',
				flags: {
					...instanceFlag,
					force: { type: 'boolean', description: 'Sleep even with players on or joining, disconnecting them' },
				},
				run: serveCommands.sleep,
			},
			wake: { summary: 'Wake a sleeping server without joining it', run: serveCommands.wake },
			notice: {
				summary: 'Hold the port of a server that is down, telling players why',
				usage: 'ender server notice <name> <what to tell players>',
				run: serveCommands.notice,
			},
			offline: { summary: 'Set online-mode=false so offline clients can join', run: serveCommands.offline },
			status: {
				summary: 'Show the server instance',
				flags: {
					...instanceFlag,
					state: {
						type: 'boolean',
						description: 'Print only its state: starting, up, stopping, asleep, closed, running or stopped',
					},
				},
				run: serveCommands.status,
			},
		},
	},

	account: {
		summary: 'Who instances play as, online or offline',
		usage: 'ender account [ls|add|import [accounts.json]|use <name>|remove <name>|assign <name>|status]',
		flags: {
			...instanceFlag,
			offline: { type: 'boolean', description: 'Add an offline identity, no sign in' },
			names: { type: 'boolean', description: 'List just the account names, one per line' },
			json: { type: 'boolean', description: 'List the accounts as JSON, with no tokens' },
			qr: {
				type: 'boolean',
				default: true,
				description: 'Show a scannable code for signing in from a phone',
				off: 'Show only the code, no scannable square',
			},
		},
		subcommands: {
			ls: { summary: 'List accounts, online and offline', run: accountCommands.ls },
			add: { summary: 'Sign in, or add an offline identity with --offline', run: accountCommands.add },
			import: {
				summary: "Sign in the Microsoft accounts Prism signed in, once each, through ender's own app",
				run: accountCommands.importAccounts,
			},
			use: { summary: 'Choose which account instances play as', run: accountCommands.use },
			remove: { summary: 'Forget an account', run: accountCommands.remove },
			assign: { summary: 'Bind one instance to one account', run: accountCommands.assign },
			status: { summary: 'Show the sign in configuration', run: accountCommands.status },
		},
		run: accountCommands.ls,
	},
	desktop: {
		summary: 'Put an Ender icon in the app menu that opens ender web',
		usage: 'ender desktop [add|remove]',
		subcommands: {
			add: { summary: 'Add the icon, or bring it up to date', run: desktopCommands.add },
			remove: { summary: 'Take the icon away', run: desktopCommands.remove },
		},
		run: desktopCommands.add,
	},
	upgrade: {
		summary: 'Replace this ender with the newest release',
		usage: 'ender upgrade',
		flags: { force: { type: 'boolean', description: 'Download it even when this is already the newest' } },
		run: upgradeCommands.upgrade,
	},

	config: {
		summary: 'Read or write global settings',
		usage: 'ender config [key] [value]',
		flags: { json: { type: 'boolean', description: 'Show every setting as JSON, for a program to read' } },
		run: settingsCommands.config,
	},
	java: {
		summary: 'Java runtimes: what is here, and what Mojang publishes',
		usage: 'ender java [install <component>]',
		flags: { refresh: { type: 'boolean', description: 'Probe again instead of using the cache' } },
		subcommands: {
			list: { summary: 'Show managed, system and installable runtimes', run: settingsCommands.javaList },
			install: { summary: "Fetch one of Mojang's runtimes", run: settingsCommands.javaInstall },
		},
		run: settingsCommands.javaList,
	},
};
