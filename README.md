# ender-launcher

Minecraft instances, mods, modpacks and servers from one small program, `ender`. It installs mods from where their source lives, keeps a household of clients and its server on one pack, and starts the game itself, with no launcher in between.

<p align="center"><a href="https://fatlard1993.github.io/ender-index/get"><img src="assets/get-ender.svg" alt="Get ender for Windows, macOS and Linux" width="360"></a></p>

Get ender offers the download for your system and leaves an Ender icon. Open it, and the index of mods opens in your browser with your instances beside it: make one, add mods with a button, and launch.

![ender web searching the index for lithium, installing into the survival instance, with Lithium's scan and its Install button](assets/ender-web.png)

Or from a terminal, on Linux or macOS:

```
curl -fsSL https://raw.githubusercontent.com/fatlard1993/ender-launcher/main/install.sh | sh
ender new survival && ender launch
```

Windows and Homebrew are in [Getting started](#getting-started).

|  | ender | Prism | Modrinth App, CurseForge app |
| --- | --- | --- | --- |
| What it is | one program for the terminal, with a page in the browser | a desktop app | a desktop app |
| Where mods come from | their own releases on GitHub, Codeberg or GitLab, through the [ender index](https://fatlard1993.github.io/ender-index/), and Modrinth and CurseForge | Modrinth and CurseForge | its own store |
| What a mod's code can reach | shown on its index page and by `ender scan`; a jar that reads other programs' logins is held back until you say | not shown | not shown |
| One pack across a household | `ender follow`, and every client and the server take its changes at launch | packwiz and a pre-launch command, set up per instance | a pack published to its store, which the app updates |

**What the index covers.** About three in five of the mods it lists are read from the jars on their releases, with their scans; the rest have only their source, and ender builds one of those when you allow it. Most popular mods put their jars on Modrinth or CurseForge, so a real pack is usually a mix: ender installs those from there too, and the scans come with the ones from the index.

## What it does

- **In the browser.** `ender web` opens the index with your instances beside it: install a mod with a button, make instances from what you collected or from a pack, watch an import or update as it runs, launch, publish a pack, sign in players, and update ender itself.
- **Instances.** Make one for any Minecraft version with Fabric, Quilt, Forge, NeoForge or none; clone it, move it to another version, delete it with its worlds kept aside. ender fetches the Java each version needs.
- **Mods from their source.** `ender add gh:owner/repo` installs a mod from its own releases on GitHub, Codeberg or GitLab, with what it depends on; Modrinth and CurseForge mods too (`mr:`, `cf:`), and a mod you are writing is built from its Gradle project. `ender update` moves each to its newest compatible build, and `ender scan` shows what a jar's code can reach before you trust it: running programs, the network, native code.
- **Search.** `ender search` looks through the [ender index](https://fatlard1993.github.io/ender-index/), mods found where their source lives and read from their own jars, beside Modrinth and CurseForge. CurseForge is searched in full only with a key of your own; without one, a CurseForge mod is found by its exact slug ([CurseForge without a key](#curseforge-without-a-key)).
- **Any modpack.** `ender import` takes a Modrinth `.mrpack`, a CurseForge zip, a packwiz pack, a CurseForge instance kept in a repository, a Prism instance or an ender pack, from a file or a link, resource packs, shader packs and optional mods included. A packwiz pack's CurseForge mods come from Modrinth where it has the very same file, and `ender export --mrpack` writes a pack any launcher reads.
- **A pack everyone follows.** An ender pack is one small file naming the mods chosen. `ender export --gist` publishes one, and publishing again updates the same gist; `ender follow` puts any instance on it, and `ender launch --update` reads it again before every launch, so every client in the house runs the same mods, packs, settings and servers without anyone copying jars.
- **Servers.** A server instance is made and filled the same way, and `ender server start --update` takes new releases each time it starts.
- **Accounts.** Microsoft sign-in, on this machine or from a phone by scanning a code, or offline identities; each instance plays as the account it is given.
- **The people who make them.** `ender support` says how to support the authors of an instance's mods, and `ender share` puts a screenshot and its story on the mods' pages in the index. A mod's author runs `ender submit gh:owner/repo` to have the index list it within minutes, rather than when its discovery finds it.
- **No mirror to wait for.** ender reads Mojang's and the loaders' own metadata, so a snapshot plays the day it ships. Prism waits on a metadata service of its own, which takes days to take a new version in.

## Getting started

ender is one file, with nothing else to install: it fetches the Java each game version needs itself.

To skip the terminal, [Get ender](https://fatlard1993.github.io/ender-index/get) offers the download for your system: a disk image for macOS 13 or later, on Apple silicon or Intel, or an installer for Windows, each also on the [newest release](https://github.com/fatlard1993/ender-launcher/releases/latest). Each leaves an Ender icon that opens ender web in your browser, which stops once its page has been closed a while. Neither is signed: macOS asks you to allow Ender once in System Settings, Privacy & Security, and Windows SmartScreen needs More info, then Run anyway.

The Windows installer puts `ender` on your PATH; on a Mac, Settings in ender web has Add ender to Terminal, which links it into `/usr/local/bin` once you give your password, and leaves alone an `ender` something else put there, such as Homebrew's.

On Linux or macOS:

```
curl -fsSL https://raw.githubusercontent.com/fatlard1993/ender-launcher/main/install.sh | sh
```

On Windows, in PowerShell:

```
irm https://raw.githubusercontent.com/fatlard1993/ender-launcher/main/install.ps1 | iex
```

With Homebrew:

```
brew install fatlard1993/tap/ender
```

Each checks the download against the release's sha256 before installing it. The two scripts also add an Ender icon to the app menu (`ENDER_DESKTOP=0` skips it; with Homebrew, run `ender desktop`), and `ender desktop remove` takes it away. When the install folder is not on your PATH yet, the script prints the line that puts it there. `ender upgrade` brings an installed ender up to the newest release, checked against the sha256 the release lists; one Homebrew installed is left to `brew upgrade`.

Then make an instance and play it:

```
ender new survival
ender launch
```

With no flags, `ender new` is the newest release on the newest stable Fabric loader, and the first instance you make is the one later commands act on. The game plays offline until you sign in with `ender account add`; see [Accounts](#accounts).

If you have a modpack, start from it:

```
ender import pack.mrpack --sync
ender launch
```

If you have a Prism instance already, adopt it rather than rebuild it:

```
ender import ~/.local/share/PrismLauncher/instances/suite
ender account import
ender launch
```

Import reads the version and loader out of `mmc-pack.json`, follows `.minecraft` to wherever it really points, and asks Modrinth to identify the jars already in `mods/`. What it recognizes becomes a declared mod. What it does not recognize is listed and then left exactly where it is. `ender account import` names the Microsoft accounts Prism signed in and asks for one sign in each, through ender's own app: Prism's tokens answer to Prism's app registration, which is Prism's to use, so ender keeps none of them.

To browse mods rather than name them, `ender web` opens the [index](https://fatlard1993.github.io/ender-index/) in your browser with your instances beside it: pick one, and each mod says whether it is installed, with a button to add or drop it. Its Instances page makes instances from a list of mods or from a pack, updates, launches and deletes them, and publishes one as a gist; what takes a while shows ender's progress as it goes, and a launch reports how the game ended. A release carries the index's pages inside it; the mods themselves load live. It serves `http://localhost:7460` (`--port` for another), and answers only pages it served itself. `--until-idle`, as the Ender icon runs it, stops once no page has been open for a while and nothing it started is running.

## Packs

`ender import` takes a pack as readily as an instance, and decides which kind it is by looking inside rather than at the extension:

| Shape | What it carries | What import does |
| --- | --- | --- |
| Modrinth `.mrpack` | `modrinth.index.json` + `overrides/` | version, loader, and each listed file as a checksummed entry in `mods/`, `resourcepacks/` or `shaderpacks/`; a file marked optional is offered, off |
| CurseForge `.zip` | `manifest.json` + `overrides/`, in an export or kept in a repository | version, loader, and each mod by project and file id; one marked `required: false` is offered, off |
| packwiz | `pack.toml`, `index.toml` and a `.pw.toml` per mod or pack | version, loader, and each mod, resource pack or shader pack by its Modrinth or CurseForge id or its link; an `[option]` is offered with its description, on when its default is |
| CurseForge instance | the CurseForge app's `minecraftinstance.json`, kept in a repository as the pack | version, loader, and each mod, resource pack or shader pack by project and file id, from Modrinth where it has the very same file; one the app turned off is offered, off |
| A plain zip of jars | jars, and nothing else | lays them in `mods/`; needs `--minecraft`, because nothing in it says |

A pack can also come by link, from a gist, or from a repository: `ender import gh:owner/repo` reads an `ender.pack.json`, packwiz `pack.toml`, CurseForge `minecraftinstance.json` or CurseForge `manifest.json` at its root, or else the newest release's `.mrpack`.

Whatever a pack carries as loose files is unpacked into the game directory, then offered to Modrinth by hash. A bundled jar that turns out to be a published mod becomes a declared, updatable entry; one that does not is listed and left alone, the same as any jar you dropped in yourself. A pack's `client`/`server` markings are honored: `ender import pack.mrpack --server` makes a server instance and leaves out what the pack says is client-only. A server instance also leaves out any jar whose own metadata says it runs on the client alone, from any pack or source.

What a pack offers as optional stays off until a player turns it on, unless the pack turns it on by default. `ender optional` lists each, with what it adds, and `ender optional on zoomify` or `off` changes one; the choice holds through updates. `ender web` shows the same switches on the instance.

### Keeping clients on a pack

An ender pack is one small file, `ender.pack.json`, naming the game version, the loader and the mods chosen; what they need is resolved where it is installed. `ender export` writes one from an instance, and `ender export --gist` publishes it as a secret gist; publishing the same instance again updates that gist, so whoever follows it gets the change (`--new` starts another), and `--list` asks the index to list it, as your GitHub account. Kept in a gist, it is a pack anyone can follow:

```
ender import gist:aa5e1f0c9b2d4e6f8a1b3c5d7e9f0a2b
ender launch family --update
```

An instance already set up follows an ender pack, a packwiz pack, or a CurseForge instance or manifest kept in a repository with `ender follow <pack> --instance <name>`; an `.mrpack` or CurseForge zip is imported once rather than followed: its game directory and worlds stay, and its own mods give way to the pack's (`--keep` keeps them beside it). A jar copied into `mods/` by hand that is another copy of a mod the pack installs would stop the game loading, so sync moves it to `mods-displaced/` and says so. An instance imported from an ender pack remembers where it came from too. `ender update` reads the pack again first: mods it added come in, mods it dropped go, its pins hold, and mods added beside it stay. `ender launch --update` does that before every launch, and when the update cannot run, says why and launches what is installed. When the pack has moved to another Minecraft version and its mods cannot come along, the instance stays on the version it was on, so it still starts, and moves at the next update that can bring them. A pack in a gist or a GitHub repository keeps every version it has been, as the gist's revisions or the commits that changed the repository's pack file, so moving on can wait: `ender revision` lists them, newest first, with the Minecraft version each plays on, `ender revision <id>` holds the instance at one, so every update and launch keeps to it, and `ender revision latest` follows the newest again. A repository that only releases its pack as an `.mrpack` keeps no versions to hold. The instances page in `ender web` has the same list under Pack versions. A pack can need a newer ender than the one that reads it; `ender config upgradeOnLaunch true` has ender bring itself up to date before each launch and then launch on the new code: a release binary from the newest release, a checkout by `git pull --ff-only`. Offline, or with a checkout that has commits of its own, it launches as it is. A gist is read through GitHub's API, so an edit reaches the next update at once, whichever of the gist's links was imported.

An instance imported from a packwiz pack follows it the same way, from a repository, a file, or the link to its `pack.toml` that packwiz-installer is given: its update takes the pack's mods, loader version, optional choices and files. A pack read by its link is fetched file by file, each checked against the hash its index records. One imported from a CurseForge instance or manifest in a repository follows it the same way: its mods, loader version and files.

### The ender pack format

```json
{
	"format": 1,
	"name": "Family",
	"version": "3",
	"author": "Ada",
	"summary": "What we play on Fridays",
	"minecraft": "1.21.1",
	"loader": "fabric",
	"loaderVersion": "0.16.9",
	"memory": 6144,
	"mods": [
		"sodium",
		"gh:CaffeineMC/lithium",
		{ "spec": "mr:zoomify", "optional": true, "description": "Zoom with C", "default": true }
	],
	"resourcepacks": ["mr:faithful-32x"],
	"shaderpacks": [{ "spec": "mr:complementary-reimagined", "optional": true }],
	"servers": [{ "name": "Ours", "address": "play.family.example:25570" }]
}
```

Only `minecraft`, `loader` and `mods` are needed.

- **`format`** is the version of this format, which ender writes; a pack without one is format 1. New fields are added without raising it, and an ender that does not know a field passes over it. It goes up only for a change an older ender would misread, which reads the pack anyway and says to upgrade.
- **`mods`** are specs as `ender add` takes them, each a string or `{ "spec", "version" }` to pin one, naming where a mod is published: never a jar or a gradle project on the machine that made the pack, which another machine has not got. What they need is resolved where the pack is installed, from the index.
- **`resourcepacks` and `shaderpacks`** are Modrinth (`mr:`) or CurseForge (`cf:`) projects, or https links. They go into their own folders, and ones new to an instance are turned on: in `options.txt`, and for Iris when it has no settings yet.
- **`optional`** makes any entry a choice for the player, with a `description` of what it adds; `default: true` has it on until they turn it off.
- **`loaderVersion`** pins the loader, and goes only with a loader, not `vanilla`, so every player runs the one the pack was tested with; without it, each gets the newest. `ender export --pin-loader` writes the instance's.
- **`memory`** is whole megabytes, from 1024 to 65536: the most the game may take, kept until a player sets their own.
- **`servers`** are added to the game's multiplayer list after a player's own, and taken off when the pack drops them. `ender export --servers` writes an instance's list.
- **Files beside the pack** in a repository or a zip, such as `config/`, `kubejs/`, `datapacks/` or `options.txt`, are laid down on import. On update, a file the pack changed is rewritten while the player's copy is still the pack's; one they edited is kept, and the update says so. A pack in a gist is one file and carries none.

`ender export --mrpack` writes an instance as a Modrinth `.mrpack` of what it installed, with each file's hashes from disk and the files its pack laid down as overrides, for any launcher that reads them; an optional entry goes in only when this instance has it on. `--version` and `--author` name the pack, in either format.

### What packs leave out, and why

- **Commands run before or after the game, and JVM arguments.** A pack from a stranger would run them on your machine, and a `-javaagent` argument is code. `memory` is the part of those settings a pack can safely ask for.
- **One pack for several game versions.** A pack is a set of mods tested together on one version; another version is another pack.
- **Worlds, and a world's own data packs.** They belong to a world, not to an instance, and a world download is not a pack. Data packs meant for every world travel as files: in `datapacks/` or `global_packs/`, as Global Packs, Data Loader and Global Datapacks read them, or under `config/`, as Paxi and Open Loader do.
- **A repository's own files.** A pack kept in a repository carries its readme, license, docs and tooling too; ender lays down only the folders the game and its mods read, such as `config/`, `kubejs/`, `datapacks/`, `journeymap/` or `fancymenu_data/`, and says on import which it left out.
- **Jars beside an ender pack.** A jar committed into an ender pack's `mods/` is left out and said, as an ender pack names its mods by where they are published, so each is checked and updated. A packwiz pack brings the jars its index lists in `mods/`, as packwiz-installer does, and an `.mrpack` or CurseForge pack its bundled ones; each is offered to Modrinth by hash, becoming a declared, updatable mod where Modrinth has it and listed where it does not.
- **A side written for each mod.** Each jar already says whether it runs on the client, the server or both, and ender reads that rather than ask a pack author to repeat it.

## Accounts

```
ender account                    who you can play as
ender account add --offline Bob  an identity that needs no sign in
ender account add                sign in to a Microsoft account
ender account import             sign in Prism's Microsoft accounts, once each, through ender's app
ender account use <name>         choose which one instances play as
ender account assign <name>      bind one instance to one account
ender account remove <name>      forget one
```

Who plays is always an account, either offline or Microsoft, and the two sit in one list and switch the same way. An offline one is a name and the uuid vanilla derives from it, so it is the player that name has always been, only one you can keep several of and move between. A username set the older way, `ender config username` or `ender set username` on an instance, becomes the offline account of that name the first time ender runs, and setting one still works the same way. `ender web` lists, adds and switches accounts too, and gives each instance its own. That is what makes testing your own multiplayer worth doing locally: two instances, two names, two uuids, one `online-mode=false` server.

Sign in is the Microsoft device code flow, through ender's own app registration, so there is nothing to set up first. ender renews a sign in only through that app: an account signed in through another launcher's, such as one an older ender took over from Prism, plays until its token ends, and then asks for one sign in with `ender account add`; `ender account` marks it. ender shows a short code and a scannable square that opens Microsoft's page on a phone (`--no-qr` leaves the square out); you type the code into that page, and the tokens live in `accounts.json` with owner-only permissions. A Minecraft token lasts a day and is renewed from the Microsoft one when it goes stale, so signing in is a thing you do once.

Without an account, instances launch offline as `Player`. An offline player's UUID is derived from the name the way vanilla derives it, so worlds and inventories follow the name and a save made under an online account still knows you. A failed sign in is an error rather than a silent downgrade: a token that cannot be renewed is worth hearing about, not quietly swapping you into a game that cannot join anything.

An offline client cannot join a server running `online-mode=true`. For a server this tool manages, `ender server offline` turns that off, and a newly provisioned server is set that way from the start.

## Instances

An instance is a manifest and a game directory, nothing more:

```
ender ls                     list them, with the active one marked
ender new <name> [mod...]    create one, optionally with mods
ender use <name>             set the active one, so later commands need no --instance
ender info                   what it is and what is installed
ender set [key] [value]      change a setting; bare `ender set` lists what is settable
ender bump <version>         move to another Minecraft version, carrying the loader
ender clone <src> <name>     copy one under a new name
ender explain                the launch plan, and where each piece of it came from
ender delete <name>          remove it; --purge takes the game directory too
ender kept                   the game directories deleted instances left behind
```

`new` takes mods, so an instance and its contents are one command:

```
ender new suite lithium modmenu mr:sodium
```

Mods named on the line are resolved before the instance is created, so a typo leaves nothing behind to clean up, and anything they require comes along with them.

`ender bump 26.4` moves an instance to a new snapshot and re-resolves the loader with it, which is the whole of what a version bump takes.

Deleting an instance keeps its game directory, worlds included: one inside the instance is moved to `kept/` in ender's data directory, and only `ender delete --purge` removes it. `ender kept` lists what is kept and how large, and `ender kept remove <folder>` (or `--all`) clears it.

The game directory is the instance's own by default, but `--game-dir` points at a directory you already have. A working tree is a perfectly good game directory.

`--loader` takes `fabric` (the default), `quilt`, `forge`, `neoforge` or `vanilla`, and each launches with its own loader metadata. A loader ender does not know is refused rather than quietly answered with a vanilla launch.

`ender launch` takes a few more things for the game itself:

```
ender launch --server play.example.net   join a server as soon as the game is up
ender launch --world "New World"         open a save the same way
ender launch --width 1280 --height 720   the window size
ender launch --dry-run                   print the java command instead of running it
```

An instance starts once at a time. A second `ender launch` while the first is still updating, or while its game is open, says so and exits 1 rather than starting another copy that the server would turn away as a duplicate login; on Linux with xdotool it brings the open game's window to the front. Started from a desktop button, with no terminal to read, `ender launch` says the same in a desktop notification that follows the launch through: starting, opening, and a crash if there is one.

`ender install` downloads everything an instance needs without launching it. For scripts, `ender ls --names` and `ender account --names` print bare names, one per line, and `ender ls`, `ender info` and `ender account` take `--json`.

## Mods

```
ender search backpack        the index, Modrinth and CurseForge, narrowed to the active instance
ender add lithium cf:jei     add and install
ender drop lithium           remove from the manifest and from disk
ender sync                   make mods/ match the manifest
ender update                 move to the newest compatible builds
ender scan [jar|mod]         what installed mods, or any jar, can reach
```

Fabric is the default loader; `--loader` picks Quilt, Forge, NeoForge or vanilla instead. Fabric API is not added for you, because it is not always wanted (Sodium and Lithium declare no dependencies at all) and because anything that does need it names it as a dependency, which ender follows on its own.

A mod is written one of these ways:

| Written                                         | Source                       |
| ----------------------------------------------- | ---------------------------- |
| `lithium` or `lithium@<tag>`                    | the index, by mod id         |
| `CaffeineMC/lithium` or `gh:CaffeineMC/lithium` | a GitHub release             |
| `cb:owner/repo` or `gl:group/project`           | a Codeberg or GitLab release |
| `modrinth:sodium@0.5.8` or `mr:sodium`          | Modrinth, optionally pinned  |
| `cf:jei` or `curseforge:jei@<file name>`        | CurseForge                   |
| `./build/libs/mod.jar`                          | a jar on disk                |
| `https://example.com/mod.jar`                   | a direct download            |

A bare name is a mod id, and it is looked up in the index: the repository, on GitHub, Codeberg or GitLab, whose own jars declare that id. `ender add lithium` says `lithium is gh:CaffeineMC/lithium` and declares that. A name the index does not know is refused rather than looked for elsewhere, and the refusal names the `mr:` and `cf:` spellings that reach Modrinth and CurseForge. Any jar can declare any mod id, so a name is only taken to mean a repository with at least 50 stars; one claimed only by newer or unknown repositories is refused too, and `ender search` lists them for you to name the one you mean as `gh:owner/repo`. Sodium is the common case today: its source is on GitHub, but its recent releases carry no jars, so `ender add sodium` says it has nothing for the instance and names `mr:sodium`. A jar whose own metadata gives no game version is judged by the `mc<version>` in its file name, and without one is taken only from a repository that never declares a version on any jar, as a library that runs everywhere does; an old build is never installed on a guess. Entries already in a manifest keep the source they were declared with.

Required dependencies come along unless you pass `--no-deps`.

### Mods you are writing

A path naming a Gradle project is a mod source in its own right, not just a jar:

```
ender add ../minecraft/pandorical
ender sync --build          # rebuild every project-sourced mod, then deploy
```

The version comes from the project's `gradle.properties` at every sync, so a rebuild is picked up with no manifest edit and the previous jar is removed. That is the whole reason to point at the project rather than at a jar: a path with a version in it goes stale the moment you bump it.

The jar itself is found by its version rather than by its name, because the name is not derivable: some projects set `archives_base_name`, some compute it from `mod_id`, some append the author. What holds across all of them is that a jar ends with its version, and that `-sources` and `-testsupport` put their classifier after the version rather than before. `build/libs` keeps every version ever built, so the declared one is picked exactly rather than the newest file.

A project built against a different game version than the instance is refused rather than deployed, and a version that was never built says so instead of silently installing an older jar. `--build` runs the project's own `gradlew` first; without it, nothing is built behind you.

### Mods with no built release

A repository the index lists only by its source, with no jar on its releases, installs by building it: `ender add gh:owner/repo --build` downloads the zip of the commit the index read and runs its own gradle wrapper with a JDK of the Java its game version runs on, then keeps the jar. That runs the project's build scripts on your machine with your permissions, so it happens only once you allow it by name with `--build`. ender remembers the allowance together with the build scripts it covered: the wrapper, every `.gradle` and `.gradle.kts` file, `gradle.properties`, the `gradle/` folder, `buildSrc`, `build-logic` and any build `settings.gradle` includes. A later commit whose scripts are the same builds without asking. One whose scripts changed is held: ender names each script added, changed or removed, keeps both versions, and prints the `git diff --no-index` line that compares them; `--build` again allows the new ones. In `ender web`, a job a held build stopped says which scripts changed, shows the diff, and offers to allow them, asked twice, then runs the job again. Without it, ender says the mod has only its source, and names the line that allows building it.

### The manifest

The manifest is the file, and `ender add` is only a way of editing it. Instance state lives in `instances/<name>/instance.json`:

```json
{
	"format": 1,
	"name": "suite",
	"minecraft": "26.3",
	"loader": { "type": "fabric", "version": "0.19.5" },
	"gameDir": "/home/you/Projects/minecraft-client",
	"mods": [
		{ "source": "modrinth", "id": "fabric-api", "version": "0.160.6+26.3" },
		{ "source": "curseforge", "id": "jei" },
		{ "source": "github", "id": "FabricMC/fabric", "asset": "fabric-api" },
		{ "source": "local", "path": "../minecraft/pandorical/build/libs/pandorical-15.3.1.jar" }
	]
}
```

Edit it by hand and run `ender sync`. `format` is the version of the instance's files, this one and its lock below, as `config.json` names its own: fields are added without raising it, an instance from ender 0.3 or before has none and is read as it is, and one a newer ender wrote is read with a line saying to upgrade. An entry without a `version` floats; one with a version stays put until `ender update` releases it.

Floating means the newest **release** built for the instance's game version and loader, not simply whatever the source listed first. A stable release wins over a newer alpha, because "latest" almost never means the prerelease that landed this morning. When a version is new enough that nobody has cut a release yet, the best channel actually published is used, so a fresh snapshot still resolves. `--pre` on `add`, `new`, `sync` or `update` drops that preference and takes the newest of anything, and naming a version explicitly always wins outright.

Alongside it, `instance.lock.json` records what was actually installed, including whatever checksum the source published, if it published one. That is what makes removal safe: **sync only deletes files a previous sync put there.** A jar you dropped in by hand is reported and left alone, every time.

### CurseForge without a key

CurseForge works with no API key at all. Their project pages are behind Cloudflare and answer a scraper with 403, but two things are reachable: their own site API lists a project's files, and a public mirror turns a slug into a project id. A file's download url is then derived from its id.

That derivation is exact and unforgiving. The remainder is not padded, so file `8880075` lives under `8880/75` and `8880/075` is refused; the name must be percent-escaped, so a literal `+` is refused where `%2B` is served, and `+` is ordinary in a Fabric jar name. Both rules are pinned by tests against real files.

What you give up without a key is a checksum, because the keyless route publishes none. Those downloads are checked against the length the source declared, which catches a truncated body or an error page but is weaker than a hash: a key restores the hash. Nothing is ever installed with no check at all. There is also no keyless search, because CurseForge publishes none, so `ender search --source curseforge` looks the query up as an exact slug and says so.

Setting `ender config curseforgeKey <key>` with a key from [their console](https://console.curseforge.com/) switches to the official API, which restores search, checksums, and declared dependencies.

### GitHub releases

`ender add gh:owner/repo` takes a mod straight from the releases of the repository its source lives in; `@tag` pins one.

Repositories on GitHub, Codeberg and GitLab that ship jars in their releases are crawled every hour by [ender-index](https://github.com/fatlard1993/ender-index), which reads each jar's own metadata and scans what its code can reach. `ender search` searches that index, and only lists repositories whose jars declare a loader and game version the instance can use. Each hit says which loaders it ships for and what its newest release can reach, and says so when one of its releases was changed after it was published.

A repository the index has crawled resolves from it. The release is the one whose jar declares the instance's loader and game version, read out of the jar rather than guessed from its name, so one release carrying fabric and neoforge jars side by side hands over the right one. The download is checked against the sha256 the index computed. Dependencies come along through the index too: each mod id a jar requires is found as a repository's own mod, or else as one bundled in a release (Fabric API is forty-four modules in one jar), and anything the jar already carries inside itself is not fetched again. A required id the index does not know is said, not dropped, and so is one claimed only by a repository with fewer than 50 stars and a different owner from the mod requiring it: an author's own library is trusted by their other mods, but a stranger's claim to a mod id is not installed unasked. A jar the index lists as known bad is refused.

A repository the index has not crawled, or whose watched releases do not fit, resolves from the GitHub API instead. The newest release that ships a jar is taken. Recent release assets carry a sha256 digest and are verified against it; older ones fall back to the declared length like any other source. Picking the jar takes some care, because a Gradle release usually ships the artifact alongside its sources and javadoc. Those are skipped, then a jar naming the loader wins, then one naming the game version, then the shortest name, which is the plain artifact rather than a variant. When a release ships several real jars, an `asset` pattern in the manifest entry settles it, and the error tells you what the release actually contains.

`cb:` and `gl:` mods resolve only through the index, since ender asks no Codeberg or GitLab API directly; one the index has not crawled says so, and names the line that would get it crawled. Dependencies cross hosts freely: a Codeberg mod requiring Fabric API gets it from GitHub.

`ender config index <url or directory>` points at another index, such as a local checkout's `data` directory, and that address is read as it is. Without one, ender asks the published index's `index.json` where its data is served each run, and reads it there, so the data can move to another host without a new ender; the last address named is remembered for when that manifest cannot be read.

Unauthenticated GitHub allows sixty requests an hour. `ender config githubToken <token>` raises that, `GITHUB_TOKEN` is read if set, and otherwise the `gh` CLI is asked for its own token. Reading the index spends none of them.

### What an update can reach

When a sync replaces a downloaded jar, whether by `ender update` or by a floating entry moving on, the jar it replaces is read before the new one lands, and the two are compared. Anything the new one can reach that the old one could not is said, one line each:

```
!! github:SwordfishBE/TravelBag 1.0.4 gained network since 1.0.3: net/travelbag/util/ModrinthUpdateChecker.class (java/net/http/HttpClient.send, ...)
!! github:SwordfishBE/TravelBag 1.0.4 names a new host since 1.0.3: api.modrinth.com in net/travelbag/util/ModrinthUpdateChecker.class
```

The capabilities are `exec`, `classloading`, `native`, `network` and `unsafe`, read from the classes themselves, nested jars included, by the exact methods they call. That includes the routes that skip the obvious calls: native code through Java 22's `java.lang.foreign`, JNA or LWJGL's loader, connections through Netty, which Minecraft provides, servers that accept connections, and agents that attach to the running game. A jar that looks classes up by name anywhere, with `Class.forName`, a class loader's `loadClass` or `Lookup.findClass`, is also held to the classes its strings name anywhere, plainly or as an array or descriptor: a name says nothing of the method, so `"java.lang.Runtime"` counts as everything Runtime could reach, `exec` and `native`. What this does not see: a name built or decrypted at run time, one kept in a resource file, and a lookup made only through `Method.invoke` or a method handle, with no `forName` in the jar. A capability the mod already had is not news, so an update checker that was there last version stays quiet. A jar can also gain classes nothing can read, which is reported the same way.

The scan also warns of what can go either way, a gain in any of which is said too: a chat `webhook`, reading Minecraft's `session` token, naming a place that starts programs with the computer (`persistence`), the `clipboard`, a jar or class `hidden` under another file's name, a mod's entry point reaching any of the capabilities in its static `initializer`, which is where fractureiser's first stage sat, and an archive two zip readers would read differently (`zip`). Each finding names the method that makes the call.

One finding is not evidence but an alarm: code naming where other programs keep logins, such as Discord's token store, a browser's saved passwords, a wallet, Telegram's or Steam's session. No mod has a reason to, and stealing those is what Minecraft malware is for, so every jar a sync installs is checked for it, and one that names them is not installed; the build it was to replace stays. If you are sure of it, run the same command again with `--trust`, which allows that jar alone, by its hash, so a later build is asked about again. The refusal ends with that hash, as `[sha256:...]`; ender web finds it there and offers to trust the jar beside the instance, then installs it by syncing the instance the job was for.

A first install has nothing to compare against, so `ender scan` answers the same question directly: with no arguments, one line for every jar in `mods/`, hand-placed ones included; given a jar path or an installed mod, the classes and calls behind each finding, the hosts its strings name, and the version of the scanner that read it; and for a mod installed from a repository, its author's explanation of a finding, when the index has one. `--json` prints the findings whole, for scripts. [What each finding means](https://fatlard1993.github.io/ender-index/findings) is on the index.

Apart from that alarm, this is evidence, not a verdict, and the sync still succeeds. What it is for is the case where a mod you trust is quietly replaced: an author's account taken over and a payload slipped into a real release, which is how fractureiser spread. A rendering mod that suddenly loads classes from a URL is worth hearing about before you launch it. Jars you built yourself, and jars on disk, are not compared.

## Servers

```
ender new world --server --minecraft 26.3
ender server provision       fetch or install the server for its loader
ender server start           run it in the foreground
ender server offline         set online-mode=false
ender server status          version, port, online-mode, what is installed
```

`ender launch` starts a server instance the same way `ender server start` does. Mods sync into a server instance exactly as they do into a client one, and every loader that can launch a client can also run a server:

| Loader          | How its server is built                                       |
| --------------- | ------------------------------------------------------------- |
| fabric          | its bootstrap jar, which fetches the rest itself              |
| quilt           | its own installer                                             |
| forge, neoforge | their own installer, started from the argument file it writes |
| vanilla         | Mojang's server jar                                           |

Fabric is the only one that ships a jar you can simply run. Quilt publishes a server profile but no bootstrap to run it with, and Mojang's server download has been a bundler since 1.18 whose own libraries live inside it, so assembling that by hand reproduces work the installers already do correctly. They are asked instead.

## Java

Every Minecraft version names the Java runtime it was built against, and ender takes that seriously rather than reaching for whatever is on the PATH.

```
ender java                   managed runtimes, what is on this machine, what Mojang publishes
ender java install <name>    fetch one ahead of time
```

The order is: an explicit `javaPath`, then a runtime ender already manages, then a local JDK whose major matches exactly, and only then Mojang's own runtime for that version, fetched on the spot. That means a machine that already has the right Java downloads nothing, while a version whose major is missing still gets the runtime it expects instead of a nearby one pressed into service. Launching a 1.16.5 instance on a machine with only Java 25 installs `jre-legacy` and uses it.

Runtimes are identified by asking each binary its version rather than by reading its path, because paths lie, and the answer is cached against the binary's mtime so an in-place upgrade is noticed. `ender config manageJava false` turns the fetching off and keeps discovery.

## Older versions

Since 1.19 the game unpacks its own native libraries out of the classpath, and ender only has to make the directory. Before that, natives ship as jars the launcher is expected to unpack, so ender unpacks them. Both shapes are handled, and there is no version floor.

## Caches

Libraries and assets are shared across instances, under `~/.local/share/ender-launcher`. On the first install, any file another launcher already has is hardlinked rather than downloaded, so adopting a Prism setup costs close to nothing in either bandwidth or disk. Set `ENDER_HOME` to put everything somewhere else.

## What ender runs on

- **Systems:** each release is built for Linux on x64 and arm64, macOS 13 or later on Intel and Apple silicon, and Windows on x64. The tests run on all three systems on every push.
- **Loaders:** ender installs vanilla, Fabric, Quilt, Forge and NeoForge, and reads mods' metadata for each. The tests cover reading mods, packs, accounts and sync; they do not install a loader or start the game, which need Mojang's and the loaders' own servers.
- **Minecraft:** there is no version floor. Before 1.19 a version's native libraries ship as jars, which ender unpacks; see [Older versions](#older-versions). Each version gets the Java it names; see [Java](#java).
- **Played:** what ender's author plays on it is Minecraft 26.3 with Fabric, as a client and a server, on Linux. Other versions, loaders and systems are built and tested as above, not played day to day.
- **Unsigned:** the macOS and Windows apps are not signed, which costs a yearly fee, so each system warns before opening one the first time. Signing them is the first thing donations go to.
- **`ender` in a Mac's Terminal:** Add ender to Terminal links Ender.app's own binary into `/usr/local/bin`, so every account on the Mac runs it as `ender`, and whoever can replace Ender.app can change what that command does, as with any app installed for one user.

## Stability

From 1.0, a release in the same major version will not break:

- **The commands and their flags** as `ender help` lists them: none is taken away or changes what it does. New ones are added.
- **What `--json` prints**, from `ender ls`, `info`, `optional`, `scan`, `submit`, `support`, `account ls` and `export --gist`: fields are added, never taken away or changed in meaning.
- **The pack format**, `ender.pack.json`, which names its `format`: fields are added without raising it, a change an older ender would misread raises it, and ender reads every format before its own.
- **An instance's files and `config.json`**, which name their `format` the same way: an ender reads every instance and config an older one wrote.
- **The index's data**, which keeps [its own promise](https://github.com/fatlard1993/ender-index#stability).

What may change in any release, said in its notes:

- **`ender web`'s API**, under `/api/`. It serves the index's pages that ship inside the same ender, and nothing else is meant to call it.
- **Output for people**: the wording of the lines ender prints without `--json`.
- **Caches** under `~/.local/share/ender-launcher`, and how ender picks among mods claiming the same id.
- **What the scanner finds**: new findings are added as it learns to read more.

Until 1.0, a 0.x release may change any of these, and its notes say which.

## Working on ender

Run it from a checkout with [Bun](https://bun.sh):

```
git clone https://github.com/fatlard1993/ender-launcher
cd ender-launcher
bun install
bun link            # puts `ender` on your PATH
bun test
```

`bun run compile` builds the single binary the releases carry. A release is a tag `v<version>` matching `package.json`, with that version's section in [CHANGELOG.md](CHANGELOG.md), which becomes its notes. `ender web` from a checkout builds the pages of an ender-index checkout beside it each time it starts; `ENDER_SITE` names any other built site. When a command fails, `ENDER_DEBUG=1` prints the stack behind the error under it.

## License

MIT, see [LICENSE](LICENSE).
