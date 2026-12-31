# Changes

Each release's notes, newest first. A release is published with its section here as its notes.

## 0.5.7

### Servers

- `ender server sleep` puts a running server to sleep now rather than once it has been empty for a while. It refuses while anyone is on or joining, unless given `--force`. The server has to have been started with sleep set.
- `ender server wake` starts a sleeping server without anyone joining, and waits until players can come in. A server still going to sleep starts again once it has saved.

### Following a pack

- An ender pack kept in a gist is read with the sign-in the `gh` command holds, as mods already are. Several launches from one household no longer run out of the sixty reads an hour GitHub allows an address without one.

## 0.5.6

### Servers

- A server can sleep while nobody is on it. With sleep set, `ender server start` stops the game once it has been empty for a while, 2 hours unless told otherwise, and keeps its port the whole time: the server still shows in the multiplayer list, and the game starts again when a player joins.
- A server that sleeps takes the newest releases each time it wakes, as one started with `--update` does.
- `ender server status --state` says in one word whether a server is running, asleep or stopped, and `ender server notice` answers on a stopped server's port with the reason.

### Following a pack

- A start with `--update` still updates the mods when the pack cannot be read, such as when GitHub refuses. It takes the list the pack gave last time, and the notice of the game opening says what the update missed. `ender update`, `ender follow` and `ender revision` still fail then, since they would pass an old list for the newest.

## 0.5.5

### Following a pack

- `ender diff` lists how an instance differs from the pack it follows: the pack's mods you dropped, the versions you pinned beside the one the pack names, the mods you added, and jars put in `mods/` by hand. `ender info` lists the same. Jars moved to `mods-displaced/` are counted in one line rather than listed, as the game does not load them.
- An instance's card in ender web shows the same: the mods dropped from its pack, each with Add back, a pin beside the pack's version with Follow the pack, and the jars ender did not put there.
- `ender revision` says under each version of a pack what it changed from the one before: the mods it added, dropped, pinned or moved. The card's Pack versions say it too. It covers ender packs and CurseForge ones; a packwiz pack keeps its mods in another file, so its versions do not say.

### Installing

- Each release carries a `.deb` and an `.rpm` for x64 and arm64, for Debian, Ubuntu, Fedora and their relatives. Each installs ender as `/usr/bin/ender`, puts Ender in the app menu and makes ender what opens `ender://` links, for every user on the machine. It recommends bubblewrap, which the sandbox runs the game in.

## 0.5.4

### Feedback in ender web

- Updating ender from the page says where it is, with a bar: the download as ender counts it, the restart, and the wait for the new ender to answer, where one line stood through all three. Once the page reloads, it says which ender it is now. The count comes from the ender doing the download, so it first shows when updating from 0.5.4 to a later release.
- `ender upgrade` counts the megabytes of the new binary as it downloads, where it said nothing between starting the download and finishing it.
- An instance's card says what a finished job came to in ender's own words, such as "3 mods updated" or "Everything was already current", where it said "done", and its bar moves the whole time a job works, filling where ender counts and moving without a count where it cannot, where it showed only during a download.

## 0.5.3

### Launching

- An instance's card leaves out the servers the game keeps hidden in its multiplayer list after a quick play join, as `ender launch --server` and the `server` setting make, which each showed as another "Minecraft Server". `ender info` and `ender export --servers` leave them out too, so a pack no longer carries them.
- The card's launch choice says which is a world and which a server, and names each server by its address beside its name.

### Suggesting mods

- An instance's card asks to suggest its mods only at 50 and 100 hours, until you pick or say not now, where every card kept a button as wide as the card to open the list. `ender suggest` picks them at any time.

## 0.5.2

### Settings

- `ender web`'s Settings page changes everything `ender config` holds: updating ender before each launch, reviewing mod updates, prereleases, memory, Java, the sandbox, sharing crashes, the index, and the GitHub token and CurseForge key, which the page never shows, only whether one is kept and where. Each instance's card has Settings for everything `ender set` holds: its Minecraft version, loader, memory, Java, the server it joins, window size, sandbox, update review and game folder. A field emptied goes back to ender's setting.
- `ender config --json` and `ender set --json` list the settings for a program, a key only as whether it is set. `ender config githubToken -` and `ender config curseforgeKey -` read the key from stdin, out of the shell's history.
- `ender set <key> unset` unsets any setting but the game version, loader and game folder, where it unset only the sandbox; memory and the window size are each unset as a pair.

### Launching

- An instance's card in `ender web` launches straight into one of its worlds or one of the servers in its multiplayer list, the world played last first. `ender info` lists them, and `ender ls --json` and `ender info --json` give each client's `worlds`, `servers` and `joins`.
- `ender launch --world` takes a world by the name the game shows as well as its folder, and refuses one the instance does not have, naming those it has, before the game starts. On an instance set to join a server, `--world` opens the world instead; the game was handed both before.

## 0.5.1

### The sandbox

- A sandboxed game sees a controller again: 0.5.0's sandbox showed the game the GPU but not `/dev/input` or udev's record of which devices there are controllers, so a mod like Couch Controls loaded and found no pad. Showing it the input devices shows it the keyboard and mouse too: where your user can read them, a mod can read every key pressed, whichever window has it. docs/instances.md says so beside what the X11 display leaves open.

## 0.5.0

### Sign-ins and tokens

- ender keeps Microsoft sign-ins and its GitHub token in the system's credential store: the Keychain on macOS, the Credential Manager on Windows, the Secret Service on Linux. Where there is none, they stay in ender's own files, readable only by you, and ender says so once. An older ender cannot read a sign-in the store holds, so going back to one means signing in again.
- No token reaches what ender writes or prints, or the game's environment: the game's output and launch log, `--dry-run`, `ender crash` and `--share`, errors in the terminal and in `ender web`, and the JVM's crash files. The game is still started with the account's access token, which it needs to join a server. `ender launch --dry-run` printed a Microsoft account's live access token before.
- Scanner 4: a jar naming another launcher's accounts (Lunar Client's, Feather's, Prism's, PolyMC's, MultiMC's, the Modrinth App's, TLauncher's or ender's own) is held back until you allow it, as one naming Discord's or a browser's logins already was.

### The sandbox

- On Linux, `ender launch` runs the game in a bubblewrap sandbox: its mods can write only to the game's own folder and the skins it caches, and cannot open the files in the rest of your home folder: browser profiles, SSH keys and other launchers' accounts. It is not a wall around everything: a mod keeps the network, and under X11 it can read and type into other windows; docs/instances.md says what else it leaves open. The network does not reach `ender web`: it makes a key each time it starts, hands it to the page in the address it opens and keeps it where no sandbox shows it, and answers nothing but the page that holds it, where it answered any program on this machine that named its address. A page opened at its bare address shows mods but changes nothing, and says to run `ender web` again. `ender config sandbox`, or `ender set sandbox` for one instance, is `auto` (the default: sandboxed where bubblewrap is installed), `on` or `off`, and `--no-sandbox` skips it for one launch. When a game is not sandboxed, ender says in one line why. On macOS a `sandbox-exec` profile with the same intent is used only when the sandbox is set `on`, until it has been tried on a Mac. Server instances and Windows are not sandboxed.
- ender writes nothing through a link in a game folder, where a mod could have made one to have ender write outside it: a pack's files, readme and servers, mods, resource packs, `options.txt` and an undo each stop and name the link to remove instead.

### Taking a change back

- `ender undo` puts an instance's mods back as they were before its newest change, offline, from the jars it kept, and running it again redoes it. `--to` steps further back, and `--check` and `--json` say what it would do. `ender web`'s API answers the same at `/api/instances/<name>/undo`; its button is still to come.
- `ender hold <mod>` keeps a mod at the build it has through every update, `--release` lets it move again, and `ender hold` alone lists what is held.
- `ender bump` asks each mod's source for a build on the new Minecraft version first, and names the mods without one rather than moving, unless `--force`, which sets those mods aside until an update or a later bump finds them a build. A bump is one change, so `ender undo` takes it back. `--check` only asks.
- A followed pack is the default, not a cage: `ender drop` on a pack's mod keeps it out through every update, `ender add mod@version` holds a version over the pack's, and `ender add` with no version follows the pack's again. `ender info` lists these.
- `ender update --check` says what an update would change, installing nothing. With `reviewUpdates` set, each launch shows that first and asks; with no terminal to ask at, the launch plays what is installed and `ender web`'s card offers the update.

### Crashes

- A crash ends with what to run. Each launch keeps the game's output and how it ended, each sync notes what it changed, and `ender crash` reads it all: the mod at fault, by where ender has it from, the command that answers it, and what changed since the game last closed on its own. `ender history` lists every change.
- `ender crash` blames the mod whose code a crash went through, by which installed jar holds each class in its stack trace and each Mixin config it names, so a crash whose message names no mod still ends with one. It reads each loader's own dependency and loading failures (Fabric's, Quilt's, Forge's and NeoForge's) and a JVM crash in Java itself or in native code, and it reads crash reports written on Windows.
- `ender crash --share` tells the index which mod crashed, as your GitHub account in a public issue, so that mod's page can warn the next player. Only a crash in the mod's own code counts: a missing dependency, a jar for another loader, the same mod twice or the wrong Java never does. `ender config shareCrashes true` shares each crash as it happens, and `--json` says whether `--share` would send anything.
- `ender crash` works on an instance that has never closed on its own, saying there is nothing earlier to compare with. It failed there before.

### The people who make mods

- ender counts the hours each instance is played. When the game closes past 10, 50, 100, 250, 500 or 1000 hours, ender says how many authors of its mods take support, and the instance's card in `ender web` names them. Each check-in also asks for a star on ender's repository, until the GitHub account ender signs in with has given one.
- `ender suggest` lets you tell other players, through the index, which mods you play together really complement each other. It asks at 50 and 100 hours, once each, lists first the mods the index knows least about, and sends only the mods you pick, with your hours, as your GitHub account. `ender web` asks on the instance's card; `--dismiss` says not now.
- `ender submit` asks the index again about a mod it has already listed, so a new release is read within minutes rather than at the next hourly crawl.
- A mod's support links list a link given twice once, and tell two accounts on one platform apart by name, as "Ko-fi rk_01" beside "Ko-fi florianreuth".

### Packs

- A gist pack's README.md comes with it, laid into the game folder at import and at every update, and taken back when the pack drops it.
- `ender export --gist` prints the pack's invite link under the line that installs it: a page on the index that tells someone new what ender is, lists the pack's mods, and offers ender's download for their system and that line to copy. `--json` and `ender web` answer it as `invite`.

### Links and installing

- `ender open` shows the page an `ender://` link names in `ender web`, starting it if it is not running, and installs nothing until you press Install there. `ender desktop` and the Windows installer make ender the program that opens those links; an install from Scoop, winget, Chocolatey, the AUR or Homebrew needs `ender desktop` run once.
- An ender that Homebrew, Scoop, winget, Chocolatey, Nix, mise or a system package installed is left to that package manager: `ender upgrade`, the upgrade before a launch and `ender web` name the command that brings it up to date.
- The installer opens ender only when someone watched it install, never in a package manager's silent run.
- Each release attests every file it publishes, so `gh attestation verify` says which run of this repository built it.
- ender's icon is a pixel-art E built in layers: mods on top, a terminal in the middle, the ground at the bottom.

### Fixes

- ender's own git, which brings a checkout up to date, runs in the folder it names even when ender was started from a git hook or a rebase, which would otherwise point it at that repository.
- `ender web` shows a failed command's words without the marks it prints for a terminal.
- `ender launch` prints the game's log as the plain lines the game keeps in `logs/latest.log`, where it printed the XML Mojang's logging config writes for a launcher to read, and the launch log `ender crash` reads holds the same lines.

## 0.4.8

### Web

- The instances page in `ender web` has the Pack versions list 0.4.7 describes: 0.4.7's release was built with the page from just before it.

## 0.4.7

### Launching

- `ender config upgradeOnLaunch true` has ender bring itself up to date before each launch, then launch on the new code. A release binary is replaced by the newest release, checked as `ender upgrade` checks it; a checkout is fast-forwarded to its remote and installed. Offline, or with a checkout that has commits of its own, it launches as it is. Off by default. A pack can move to a Minecraft version only a newer ender can fit its mods to, and a player who had not upgraded launched into a game that refused its mods.

### Packs

- An instance following a pack in a gist or a GitHub repository can hold any version the pack has been until its player is ready to move on, from the gist's revisions or the commits that changed the repository's ender pack, packwiz pack or CurseForge manifest: `ender revision` lists the versions, newest first, with the Minecraft version each plays on; `ender revision <id>` holds one, and every update and launch keeps to it; `ender revision latest` follows the newest again. Going back to an older Minecraft warns that a world already played on the newer one may not open. The instances page in `ender web` lists them under Pack versions, with the one played marked.
- An instance a pack moves to another Minecraft version stays on the version it was on when its mods cannot move with it, and says so; the next update that can bring them moves it. The move used to stand while the mods stayed behind, so the launch that followed started the new game with every old mod, and it refused them all.

## 0.4.6

### Requirements

- A GitHub mod released since the index last crawled brings the mods its jar requires. Such a release is read from GitHub directly, and its jar is now read for what it requires, placed as an indexed one's are, and an id nothing provides is reported. It came with nothing before, so mods released the day of a Minecraft update installed without the library or API they need, and the game stopped at missing mods.
- A Modrinth mod whose jar declares the instance's Minecraft version installs even when Modrinth has not tagged it for that version. When no build is tagged for it, up to three of the loader's newest builds are read, and the first whose jar declares the version is taken. FerriteCore 9.0.0 declares `>=26.1 <27` but was tagged only up to 26.3, so a 26.4 instance refused it.

## 0.4.5

### Loaders

- An instance moves to a newer loader when its mods ask for one. After each sync, every jar's Fabric or Quilt loader requirement is read, and an instance pinned below one moves to the oldest stable loader that suits every jar, saying which jar asked. A pin was moved only by a pack or by hand before, so mods released against Fabric Loader 0.20.1 were updated on launch while the instance kept 0.19.5, and the game stopped at incompatible mods.
- A Fabric server provisions its launcher again when the jar there was built for another game or loader version than the instance pins, read from the `install.properties` the jar carries. The jar only had to exist before, so a server whose pin moved kept starting the old loader. A jar that already matches is left alone.

### Packs

- `ender import gh:owner/repo` reads a CurseForge `manifest.json` kept at a repository's root as its pack, and follows it there on update, as a packwiz pack's is followed. A CurseForge zip is still a snapshot imported once. A `manifest.json` is taken for a CurseForge one only when it says it is a Minecraft modpack, so a web app's of the same name is not.

## 0.4.4

### Launching

- An instance starts once at a time. A second `ender launch` while the first is still updating its mods, or while its game is open, says so and exits 1, where it used to start a second copy of the game that a server turned away as a duplicate login. On Linux with xdotool it brings the open game's window to the front. A launch whose ender is gone no longer holds the instance.
- `ender launch` started from a desktop button, with no terminal, shows a desktop notification on Linux that follows the launch: starting, then opening, or that it is already starting or open, could not start, or crashed. ender web's launches show their progress on the page instead.

## 0.4.3

### Requirements

- A requirement on a module Fabric API carries inside it, as Sodium's on `fabric-rendering-fluids-v1`, is checked against that module's own version rather than Fabric API's. 0.4.2 compared Fabric API's, found it short, and left Sodium out, so a pack with Iris turned on would not start.

### ender web

- `ender web` run from a checkout tells the page when its folder holds another commit or version than it started from, and every `ender web` says when it started, so the page can offer a restart and know when the restarted one answers.

## 0.4.2

### Requirements

- A mod needing a newer release of another than the index has crawled yet takes it from GitHub, when the other comes from a GitHub repository, and the sync says it came ahead of the index. When GitHub has nothing that meets it either, the mod is left out and the sync says why, so the game still starts, rather than installing a set the loader refuses whole.
- A requirement answered by a jar under another name, as `mr:geyser`'s jar is `geyser-fabric`, no longer warns on every sync, and no longer refuses `ender add` and `ender new`.

### ender web

- An instance's card lists everything it installs, grouped and counted: what its pack brings, what was added to it, what its pack offers as optional with a switch for each, its resource and shader packs, and what came in for the rest to work. Each has its picture, name and description, from the index or, for a Modrinth mod, from Modrinth; its version, where it comes from, and a link to read more. Optional entries used to show as off whatever their state, and resource and shader packs not at all.
- A pack's mods the index has not got show as cards with Modrinth's picture, name and description, beside the ones it has.

### For scripts

- `ender info --json` also gives `chosen`, the optional entries turned on; `resourcepacks` and `shaderpacks`; and `pack`, the pack the instance follows with the mods it brought.

## 0.4.1

### The index

- A record is read as its releases alone where the index publishes them, a third of its size: an update downloads a third of what it did for each mod whose releases changed, and a new instance a third for each of its mods.
- An update no longer refreshes `providers.json` every day for an instance requiring something nothing can place: an id a table a day old could not place is remembered for the week the table is kept. Adding mods still asks the newest table, as a library may be as new as the mod.
- Together, for a 100-mod instance, the day's first update went from 0.4 to 1.5 MB to about 0.25 MB, and a new instance's first from 2.3 to 1.6 MB.

## 0.4.0

### Before you upgrade

- **The index's data moved.** ender now reads it from `https://raw.githubusercontent.com/fatlard1993/ender-index/data/`, the index's `data` branch. ender 0.3 and earlier read `.../main/data/`, which the index copies there once a day until **22 December 2026** and then stops updating. An older ender keeps working after that, but from data frozen on that day: no new mods, releases or known-bad jars. `ender upgrade` before then. From 0.4, ender asks the index where its data is served, so a later move needs no upgrade.
- **A jar whose code names where other programs keep logins** (Discord's token store, a browser's saved passwords, a wallet) is held back until you trust it with `--trust`, or from `ender web`. Every other finding stays a warning.
- **A source build's allowance covers the build scripts it was given for.** A later commit whose Gradle wrapper, scripts, properties or build logic changed is held, naming each file and printing the diff, until `ender add <repo> --build` allows it again. An allowance from 0.3 is asked for once more, since 0.3 did not keep which scripts it covered.
- **A jar on the index's known-bad list is refused from any source**: Modrinth, CurseForge, a link or a pack. One listed after you installed it is taken out on the next sync.
- **A server instance leaves out client-only jars**, as each jar's own metadata says, from any source.
- **Accounts taken over from Prism need one sign in through ender's own app.** ender renews a sign in only through its app now, since Prism's tokens answer to Prism's registration; such an account plays until its token ends, then asks for `ender account add`, and `ender account` marks it. `ender account import` asks for that sign in for each of Prism's accounts.
- **`instance.json`, its lock and `config.json` now name a `format`.** Files from 0.3 are read as they are, and an older ender ignores the new field.

### Packs

- Resource packs and shader packs install into their own folders, and new ones are turned on.
- Any entry can be optional, with a description and a default; ender installs it only once a player turns it on (`ender optional`).
- A pack can pin its loader version and name its version, author, memory and servers. The servers are added to the multiplayer list after the player's own.
- A pack's config and other files reach its followers on update. A file the player edited is kept.
- Data packs for every world travel with a pack (`datapacks/`, `global_packs/`), and so do the other folders mods read from the game directory.
- packwiz packs are imported and followed like ender packs, from a repository, a file, or the link to a `pack.toml`, including the jars their index lists.
- `ender export --mrpack` writes an instance as a Modrinth pack. `--pin-loader`, `--servers`, `--version` and `--author` fill in a pack's fields.
- `ender.pack.json` names its `format`, 1. A pack from a newer format is read with a line saying to upgrade.
- A pack can no longer name a jar or Gradle project on the machine that imports it, or a path outside the game directory.

### Scanning

- Scanner 3 names the method each call is made in, reads Forge's SRG names, and warns of an entry point that does work in its static initializer and of an archive two readers would read differently. It also warns of webhooks, the session token, persistence, the clipboard and hidden code, and finds native code, connections and agents by more routes.
- `ender scan` shows a mod author's explanation under the finding it answers, from the index.

### ender web

- Trusts a held-back jar by its hash and runs the stopped job again.
- Shows a source build held for changed build scripts, with the diff, and allows it on a second confirmation.
- Turns a pack's optional entries on and off, makes an instance of a pack made on the index's site, and names your GitHub organizations so the site's Your mods lists their mods.
- Refuses every request another site could send it, each case held by a test.

### The index

- An update asks only for what changed. It reads the index's `changes.json`, the records whose releases changed in the last week, and fetches only those, instead of asking about every installed mod. It no longer downloads the 5 MB listing, and places dependencies from the index's `providers.json`, kept for up to a week, or a day when something it requires cannot be placed. For a 100-mod instance, the day's first update went from about 110 requests and 7 MB to about 5 requests and under 1.5 MB, and later updates that day to a few kilobytes.
- ender reads the index's data wherever its `index.json` says it is served, over https, and remembers that for when the manifest cannot be read, so the data can move to another host without a new ender. An address set with `ender config index` is read as it is.
- ender says once when the index publishes a newer data shape than it reads.

### Fixes

- A Forge dependency entry that names no mod is skipped, as Forge skips it.
- A mod's side is read whatever case its jar writes it in, with Quilt's `dedicated_server` as server.
- A mod spec or pack repository with an empty, `.` or `..` part, or a backslash, is refused.
- A sign-in Minecraft refuses says what Minecraft said, and what to do about it.

### Systems

- The tests run on Linux, macOS and Windows on every push.
- The installer refuses a Mac older than macOS 13, which ender's runtime needs, and Ender.app says so.
