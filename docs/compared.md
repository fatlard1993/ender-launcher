# Compared with other launchers

|  | ender | Prism | Modrinth App, CurseForge app |
| --- | --- | --- | --- |
| What it is | one program for the terminal, with a page in the browser | a desktop app | a desktop app |
| Where mods come from | their own releases on GitHub, Codeberg or GitLab, through the [ender index](https://fatlard1993.github.io/ender-index/), and Modrinth and CurseForge | Modrinth and CurseForge | its own store |
| What a mod's code can reach | shown on its index page and by `ender scan`, before it is installed; a jar that reads other programs' logins is held back until you say; on Linux the game runs in a sandbox that hides the files in the rest of the home folder, browser and Discord data, SSH keys and other launchers' logins, while it plays; its mods keep the network, and under X11 can reach other windows | not shown | not shown; the Modrinth App can run an instance in a sandbox, which keeps its mods from browser and Discord data, SSH keys and other launchers' logins while it plays |
| One pack across a household | `ender follow`: no account and no service, a file in a gist or repository you own, and every client and the server take its changes at launch | packwiz and a pre-launch command, set up per instance | Modrinth's shared instances, with a Modrinth account for every player; a server through Modrinth's own server listings or hosting |
| Running a server | `ender new world --server`, on your own machine, for any loader and any pack: it leaves out the mods whose jars say they are client-only, and takes the pack's changes when it starts | not offered | hosting to buy in the Modrinth App; a Servers tab in beta in the CurseForge app, for packs that publish a server pack |

**Keeping a group on one pack.** In ender the pack is the whole arrangement: a small file in a gist or a repository you own. Nobody signs up for anything, there is no member list to manage, the server follows the same file as the clients, and the mods in it can come from their authors' own releases as well as Modrinth and CurseForge. Anyone can read the file, fork it, or hold an older version of it.

**What the index covers.** About three in five of the mods it lists are read from the jars on their releases, with their scans; the rest have only their source, and ender builds one of those when you allow it. Most popular mods put their jars on Modrinth or CurseForge, so a real pack is usually a mix: ender installs those from there too, and the scans come with the ones from the index.

**No mirror to wait for.** ender reads Mojang's and the loaders' own metadata, so a snapshot plays the day it ships. Prism waits on a metadata service of its own, which takes days to take a new version in.
