# Compared with other launchers

|  | ender | Prism | Modrinth App, CurseForge app |
| --- | --- | --- | --- |
| What it is | one program for the terminal, with a page in the browser | a desktop app | a desktop app |
| Cost and license | free, MIT | free, GPL-3.0 | both free to use, with paid extras; Modrinth's is open source, CurseForge's is not |
| Systems | Linux, macOS and Windows | Linux, macOS and Windows | Linux, macOS and Windows |
| Where mods come from | their own releases on GitHub, Codeberg or GitLab, through the [ender index](https://fatlard1993.github.io/ender-index/), and Modrinth and CurseForge | Modrinth and CurseForge | its own store |
| What a mod's code can reach | shown on its index page and by `ender scan`, before it is installed; a jar that reads other programs' logins is held back until you say; on Linux the game runs in a sandbox that hides the files in the rest of the home folder, browser and Discord data, SSH keys and other launchers' logins, while it plays; its mods keep the network, and under X11 can reach other windows | not shown | not shown; the Modrinth App can run an instance in a sandbox, which keeps its mods from browser and Discord data, SSH keys and other launchers' logins while it plays |
| One pack across a household | `ender follow`: no account and no service, a file in a gist or repository you own, and every client and the server take its changes at launch | packwiz and a pre-launch command, set up per instance | Modrinth's shared instances, with a Modrinth account for every player; a server through Modrinth's own server listings or hosting |
| Running a server | `ender new world --server`, on your own machine, for any loader and any pack: it leaves out the mods whose jars say they are client-only, and takes the pack's changes when it starts | not offered | hosting rather than your own machine: Modrinth's own in its app, and Shockbyte's in the CurseForge app's Servers tab, in beta |

**Keeping a group on one pack.** In ender the pack is the whole arrangement: a small file in a gist or a repository you own. Nobody signs up for anything, there is no member list to manage, the server follows the same file as the clients, and the mods in it can come from their authors' own releases as well as Modrinth and CurseForge. Anyone can read the file, fork it, or hold an older version of it.

**What the index covers.** About three in five of the mods it lists are read from the jars on their releases, with their scans; the rest have only their source, and ender builds one of those when you allow it. Most popular mods put their jars on Modrinth or CurseForge, so a real pack is usually a mix: ender installs those from there too, and the scans come with the ones from the index.

**No mirror to wait for.** ender reads Mojang's and the loaders' own metadata, so a snapshot plays the day it ships. Prism waits on a metadata service of its own, which takes days to take a new version in.

**Who made the mods.** `ender support` lists the authors of an instance's mods, with a link for each way they take support.

**When something breaks.** `ender undo` puts an instance's mods back as they were before the newest change. After a crash, ender names the mod at fault when it can tell, and what changed since the game last worked.

## If you use another launcher

- **MultiMC and PolyMC** come from the same code as Prism, so most of its column holds for them. MultiMC aims for stability and simplicity over new features, and takes packs from Modrinth but not directly from CurseForge. ender reads the instance folders this family of launchers keeps.
- **ATLauncher** is built around modpacks, and like ender it makes a server on your own machine, from packs that support it. Choose it to browse for a pack and its server in a desktop app; choose ender to have the clients and the server follow one pack file you own.
- **GDLauncher** and **X Minecraft Launcher** are desktop apps that install mods and packs from both Modrinth and CurseForge. X Minecraft Launcher can also connect players directly, as if they were on one local network, which ender does not do.
- **HMCL** runs on more than ender does, FreeBSD and RISC-V among them, and installs loaders ender does not, such as OptiFine and LiteLoader.
- **Pandora** is the nearest to ender in two ways: it has an optional sandbox, and it reads game metadata with no third-party server between. It is a desktop app, takes mods from Modrinth and CurseForge, and calls itself a work in progress.
- **Untitled Minecraft Launcher** is the other one for the terminal. It is for Linux only, and its author says it will not be updated much anymore.

## When another launcher fits better

- **You want a desktop app.** ender is a terminal program whose pages open in your browser. Prism is the one to try first.
- **You want one that has settled.** ender is 0.x, so a release can still change commands or file formats; [Stability](stability.md) says what will hold from 1.0 on.
- **You are on Windows or macOS and want no warnings.** ender's apps there are not signed yet, so each system warns the first time you open one. The sandbox is on by default only on Linux; on macOS it is off unless you turn it on, and Windows has none.
- **You play something its author does not.** Day to day that is Minecraft 26.3 with Fabric on Linux. The rest is built and tested as [What ender runs on](runs-on.md) says.

## Trying it, and leaving

`ender import` takes a Prism instance, an `.mrpack`, or a CurseForge or packwiz pack, and `ender account import` signs in the Microsoft accounts Prism has. `ender export --mrpack` writes an instance as an `.mrpack` that other launchers read, if you want to move on.
