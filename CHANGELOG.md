# Changes

Each release's notes, newest first. A release is published with its section here as its notes.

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
