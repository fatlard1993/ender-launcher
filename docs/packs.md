# Packs

`ender import` takes a pack as readily as an instance, and decides which kind it is by looking inside rather than at the extension:

| Shape | What it carries | What import does |
| --- | --- | --- |
| Modrinth `.mrpack` | `modrinth.index.json` + `overrides/` | version, loader, and each listed file as a checksummed entry in `mods/`, `resourcepacks/` or `shaderpacks/`; a file marked optional is offered, off |
| CurseForge `.zip` | `manifest.json` + `overrides/`, in an export or kept in a repository | version, loader, and each mod by project and file id; one marked `required: false` is offered, off |
| packwiz | `pack.toml`, `index.toml` and a `.pw.toml` per mod or pack | version, loader, and each mod, resource pack or shader pack by its Modrinth or CurseForge id or its link; an `[option]` is offered with its description, on when its default is |
| CurseForge instance | the CurseForge app's `minecraftinstance.json`, kept in a repository as the pack | version, loader, and each mod, resource pack or shader pack by project and file id, from Modrinth where it has the very same file; one the app turned off is offered, off |
| A plain zip of jars | jars, and nothing else | lays them in `mods/`; needs `--minecraft`, because nothing in it says |

A packwiz pack's CurseForge mods come from Modrinth where it has the very same file.

A pack can also come by link, from a gist, or from a repository: `ender import gh:owner/repo` reads an `ender.pack.json`, packwiz `pack.toml`, CurseForge `minecraftinstance.json` or CurseForge `manifest.json` at its root, or else the newest release's `.mrpack`.

Whatever a pack carries as loose files is unpacked into the game directory, then offered to Modrinth by hash. A bundled jar that turns out to be a published mod becomes a declared, updatable entry; one that does not is listed and left alone, the same as any jar you dropped in yourself. A pack's `client`/`server` markings are honored: `ender import pack.mrpack --server` makes a server instance and leaves out what the pack says is client-only. A server instance also leaves out any jar whose own metadata says it runs on the client alone, from any pack or source.

What a pack offers as optional stays off until a player turns it on, unless the pack turns it on by default. `ender optional` lists each, with what it adds, and `ender optional on zoomify` or `off` changes one; the choice holds through updates. `ender web` shows the same switches on the instance.

## Keeping clients on a pack

An ender pack is one small file, `ender.pack.json`, naming the game version, the loader and the mods chosen; what they need is resolved where it is installed. `ender export` writes one from an instance, and `ender export --gist` publishes it as a secret gist; publishing the same instance again updates that gist, so whoever follows it gets the change (`--new` starts another), and `--list` asks the index to list it, as your GitHub account. Kept in a gist, it is a pack anyone can follow:

```
ender import gist:aa5e1f0c9b2d4e6f8a1b3c5d7e9f0a2b
ender launch family --update
```

Beside that line, `ender export --gist` prints the pack's invite link, `https://fatlard1993.github.io/ender-index/join?pack=gist:<id>`, for someone who has never used ender. The page reads the pack from the gist as it is now and shows its name, game version, loader and mods, each linked to its page on the index where the index has it, then says what ender is, offers the download for their system, and gives the one command to copy. A repository's pack has one too, with `?pack=gh:owner/repo`. The page reads an ender pack or a CurseForge manifest itself; a packwiz pack, or a pack released only as an `.mrpack`, it lists from the index when the index lists the pack, and otherwise says it cannot list its mods and gives the command all the same. A private repository, or a gist that has been deleted, it cannot read, and says so.

An instance already set up follows an ender pack, a packwiz pack, or a CurseForge instance or manifest kept in a repository with `ender follow <pack> --instance <name>`; an `.mrpack` or CurseForge zip is imported once rather than followed: its game directory and worlds stay, and its own mods give way to the pack's (`--keep` keeps them beside it). A jar copied into `mods/` by hand that is another copy of a mod the pack installs would stop the game loading, so sync moves it to `mods-displaced/` and says so. An instance imported from an ender pack remembers where it came from too. `ender update` reads the pack again first: mods it added come in, mods it dropped go, its pins hold, and mods added beside it stay. Following is the default, not a cage: `ender drop` on one of the pack's mods keeps it out through every update, `ender add mr:sodium@0.6.0` pins a version over the pack's, and `ender add` with the mod and no version follows the pack's again, for a mod dropped or pinned alike. `ender diff` lists these changes of your own, with the mods you added beside the pack and any jar in `mods/` that ender did not put there, or moved aside to `mods-displaced/`; `ender info` lists them too, and the instance's card in `ender web` shows them. A change to a mod the pack later drops is let go, with a line saying so. `ender update --check` says what an update would change, the pack's word and every mod's new build, and installs nothing; `ender history` lists every update that did change something.

To see an update before it is installed, `ender config reviewUpdates true`, or `ender set reviewUpdates true` for one instance. `ender launch --update` then shows what would change and asks first; launched from ender web or a desktop button, with no terminal to ask at, it launches what is installed and leaves the update waiting, and the instance's card shows the changes with an Update and play button. `--reviewed` takes an update without showing it. It is off unless you turn it on, so a launch that updates goes straight through. `ender launch --update` does that before every launch, and when the update cannot run, says why and launches what is installed. When only the pack cannot be read, as when its host is down, the mods it named last time still update. When the pack has moved to another Minecraft version and its mods cannot come along, the instance stays on the version it was on, so it still starts, and moves at the next update that can bring them. A pack in a gist or a GitHub repository keeps every version it has been, as the gist's revisions or the commits that changed the repository's pack file, so moving on can wait: `ender revision` lists them, newest first, with the Minecraft version each plays on and, for an ender pack or a CurseForge one, the mods each added, dropped, pinned or moved from the version before, `ender revision <id>` holds the instance at one, so every update and launch keeps to it, and `ender revision latest` follows the newest again. A repository that only releases its pack as an `.mrpack` keeps no versions to hold. The instances page in `ender web` has the same list under Pack versions. A pack can need a newer ender than the one that reads it; `ender config upgradeOnLaunch true` has ender bring itself up to date before each launch and then launch on the new code: a release binary from the newest release, a checkout by `git pull --ff-only`. Offline, or with a checkout that has commits of its own, it launches as it is. A gist is read through GitHub's API, so an edit reaches the next update at once, whichever of the gist's links was imported.

An instance imported from a packwiz pack follows it the same way, from a repository, a file, or the link to its `pack.toml` that packwiz-installer is given: its update takes the pack's mods, loader version, optional choices and files. A pack read by its link is fetched file by file, each checked against the hash its index records. One imported from a CurseForge instance or manifest in a repository follows it the same way: its mods, loader version and files.

## The ender pack format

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

## What packs leave out, and why

- **Commands run before or after the game, and JVM arguments.** A pack from a stranger would run them on your machine, and a `-javaagent` argument is code. `memory` is the part of those settings a pack can safely ask for.
- **One pack for several game versions.** A pack is a set of mods tested together on one version; another version is another pack.
- **Worlds, and a world's own data packs.** They belong to a world, not to an instance, and a world download is not a pack. Data packs meant for every world travel as files: in `datapacks/` or `global_packs/`, as Global Packs, Data Loader and Global Datapacks read them, or under `config/`, as Paxi and Open Loader do.
- **A repository's own files.** A pack kept in a repository carries its readme, license, docs and tooling too; ender lays down only the folders the game and its mods read, such as `config/`, `kubejs/`, `datapacks/`, `journeymap/` or `fancymenu_data/`, and says on import which it left out.
- **Jars beside an ender pack.** A jar committed into an ender pack's `mods/` is left out and said, as an ender pack names its mods by where they are published, so each is checked and updated. A packwiz pack brings the jars its index lists in `mods/`, as packwiz-installer does, and an `.mrpack` or CurseForge pack its bundled ones; each is offered to Modrinth by hash, becoming a declared, updatable mod where Modrinth has it and listed where it does not.
- **A side written for each mod.** Each jar already says whether it runs on the client, the server or both, and ender reads that rather than ask a pack author to repeat it.
