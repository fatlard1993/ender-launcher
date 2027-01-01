# ender

ender is a Minecraft launcher built around the people who make mods. It installs mods from where their authors already publish them, and it shows players who made each mod and how to support them.

<p align="center"><a href="https://fatlard1993.github.io/ender-index/get"><img src="assets/get-ender.svg" alt="Get ender for Windows, macOS and Linux" width="360"></a></p>

![ender web searching the index for lithium, installing into the survival instance, with Lithium's scan and its Install button](assets/ender-web.png)

## Why

Mod authors are underpaid. Most of them also keep the same information in several places: a description, a version list and a changelog on every site they upload to. And players rarely see who made the mods they play with.

ender and its [index](https://fatlard1993.github.io/ender-index/) work from what an author already publishes:

|  | ender and its index | Modrinth, CurseForge |
| --- | --- | --- |
| How a mod gets in | found where its source lives, with nothing to sign up for | its author uploads it |
| What it says of a mod | read from the jar: game versions, loaders, dependencies | what its author typed in |
| A new release | listed within the hour | listed once its author uploads it there too |
| What a jar's code can reach | shown before you install it, and on Linux the rest of your home folder's files are hidden from it while it plays | not shown; the Modrinth App can sandbox it while it plays |
| Leaving | a topic on the repository, no one to ask | deleting the project |

For an author, ender means more players see your work, with nothing new to keep up. Your releases stay where they are, and ender puts them in front of players beside Modrinth and CurseForge. It is also a paved path off those platforms, whenever you want it: players install straight from your own releases, so if you stop uploading to a store, they still get every release.

Players see who they are supporting:

- `ender support` lists the authors of an instance's mods, with a link for each way they take support.
- When you close the game after 10 hours in an instance, and again at 50, 100 and later, ender says how many authors of its mods take support. The instance's card in `ender web` names them. It also asks for a star on ender's own repository, until the GitHub account ender signs in with has given one.
- At 50 and 100 hours, ender offers `ender suggest`: it lists the mods you play together whose authors have not said they go together, least known first, and you can tell other players, through the index, which of them really complement each other. Only the mods you pick are sent, with the hours you had played, as your GitHub account. You can run it any time, not only when asked.
- `ender share` sends your screenshot, and the story behind it, to the pages of the mods it shows.
- An author runs `ender submit gh:owner/repo` to have the index list a mod within minutes, or read a listed mod's new release within minutes rather than at its next hourly crawl.

Modrinth and CurseForge mods install too, as `mr:` and `cf:`. Many popular mods put their jars only there, so most packs mix sources. About three in five mods in the index are read from the jars on their releases. The rest have only their source, and ender builds one only when you allow it.

## What it does

- **Instances** for any Minecraft version, with Fabric, Quilt, Forge, NeoForge or no loader. ender fetches the Java each version needs.
- **Mods** from releases on GitHub, Codeberg and GitLab, or from Modrinth and CurseForge, with what they depend on.
- **Modpacks** in any common shape: `.mrpack`, CurseForge, packwiz, a Prism instance, or an ender pack.
- **One pack for a household, with no accounts.** Publish an instance as a gist, and every client and the server that follow it take its changes at launch. Send the invite link it prints to someone who has never heard of ender: its page lists the pack's mods and gives them the download and the one command. The pack is a small file you own, which anyone can read and fork, and no service stands between you and your friends.
- **Your own server, from the same pack.** `ender new world --server` makes one for any loader and leaves out the mods whose jars say they are client-only. A server that follows your household's pack takes its changes when it starts, so it never drifts from your friends' clients. It runs on your machine or any box you have, with no hosting plan to buy.
- **A scan of every jar, and a sandbox for the game.** ender shows what a mod's code can reach: the network, other programs, native code. A jar that looks for other programs' logins is not installed unless you allow it. On Linux the game then runs in a sandbox, where its mods can write only to its own folder and the skins it caches, and cannot open the files in the rest of your home folder: browser profiles, SSH keys, other launchers' accounts. It is not a wall around everything: a mod keeps the network, and under X11 it can read and type into other windows. [What it leaves open](docs/instances.md#the-sandbox).
- **Every change can be taken back.** `ender undo` puts an instance's mods back as they were before its newest change, and running it again redoes it. `ender hold sodium` keeps a mod at the build it has through every update until you let it go.
- **A crash ends with what to run.** ender reads what the game left behind, names the mod at fault by where it came from, and says what changed since the game last worked: `ender add mr:sodium@0.6.0` takes a mod back to the build that did. `ender crash --share` tells the index which mod it was, so that mod's page can warn the next player.
- **Accounts:** Microsoft sign-in, or offline names. Sign-ins are kept in your system's credential store where it has one, and out of the game's environment and ender's output.
- **New versions the day they ship.** ender reads Mojang's and the loaders' own metadata, with no mirror to wait for.
- **All of it in your browser** with `ender web`, or from a terminal.

## Get it

[Get ender](https://fatlard1993.github.io/ender-index/get) offers the download for your system. Open the Ender icon it leaves, and `ender web` opens in your browser. The macOS and Windows apps are not signed yet, because signing costs a yearly fee, so each system warns the first time you open one. [Getting started](docs/getting-started.md) says how to get past that.

From a terminal on Linux or macOS:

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

On Debian, Ubuntu, Fedora and their relatives, each [release](https://github.com/fatlard1993/ender-launcher/releases/latest) also carries a `.deb` and an `.rpm`, which put Ender in the app menu and set ender up to open `ender://` links for every user on the machine:

```
sudo apt install ./ender_*_amd64.deb
sudo dnf install ./ender-*.x86_64.rpm
```

With Scoop, on Windows:

```
scoop bucket add fatlard1993 https://github.com/fatlard1993/scoop-bucket
scoop install fatlard1993/ender
```

Then make an instance and play it:

```
ender new survival
ender launch
```

## Learn more

- [Getting started](docs/getting-started.md): installing, your first instance, importing a pack or a Prism instance, and `ender web`.
- [Packs](docs/packs.md): the shapes ender imports, following a pack, the ender pack format, and what packs leave out.
- [Instances and accounts](docs/instances.md): making, moving and deleting instances, launch options, what ender says when the game crashes, and signing in.
- [Mods](docs/mods.md): how a mod is named, mods you are writing, the manifest, CurseForge without a key, GitHub releases, and what an update can reach.
- [Servers](docs/servers.md): running a server instance for each loader.
- [What ender runs on](docs/runs-on.md): systems, loaders, Java, older Minecraft versions, and caches.
- [Compared with other launchers](docs/compared.md): ender beside Prism, the Modrinth App, the CurseForge app and others, and when one of them fits better.
- [Privacy](docs/privacy.md): what ender keeps on your computer, what it sends and to whom, and how to remove it.
- [Stability](docs/stability.md): what stays the same from 1.0 on. ender is 0.x for now, so a release can still change commands or file formats, and its notes say which.
- [Changes](CHANGELOG.md): each release's notes.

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
