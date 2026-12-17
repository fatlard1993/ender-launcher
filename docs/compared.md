# Compared with other launchers

|  | ender | Prism | Modrinth App, CurseForge app |
| --- | --- | --- | --- |
| What it is | one program for the terminal, with a page in the browser | a desktop app | a desktop app |
| Where mods come from | their own releases on GitHub, Codeberg or GitLab, through the [ender index](https://fatlard1993.github.io/ender-index/), and Modrinth and CurseForge | Modrinth and CurseForge | its own store |
| What a mod's code can reach | shown on its index page and by `ender scan`; a jar that reads other programs' logins is held back until you say | not shown | not shown |
| One pack across a household | `ender follow`, and every client and the server take its changes at launch | packwiz and a pre-launch command, set up per instance | a pack published to its store, which the app updates |

**What the index covers.** About three in five of the mods it lists are read from the jars on their releases, with their scans; the rest have only their source, and ender builds one of those when you allow it. Most popular mods put their jars on Modrinth or CurseForge, so a real pack is usually a mix: ender installs those from there too, and the scans come with the ones from the index.

**No mirror to wait for.** ender reads Mojang's and the loaders' own metadata, so a snapshot plays the day it ships. Prism waits on a metadata service of its own, which takes days to take a new version in.
