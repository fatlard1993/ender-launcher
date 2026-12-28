# Instances and accounts

An instance is a manifest and a game directory, nothing more:

```
ender ls                     list them, with the active one marked
ender new <name> [mod...]    create one, optionally with mods
ender use <name>             set the active one, so later commands need no --instance
ender info                   what it is and what is installed
ender diff                   how it differs from the pack it follows
ender set [key] [value]      change a setting; bare `ender set` lists what is settable, --json for a program
ender bump <version>         move to another Minecraft version, carrying the loader and mods
ender clone <src> <name>     copy one under a new name
ender explain                the launch plan, and where each piece of it came from
ender crash                  why the newest launch crashed, and what to run
ender history                every sync that changed its mods, newest first
ender undo                   put its mods back as they were before the newest change
ender delete <name>          remove it; --purge takes the game directory too
ender kept                   the game directories deleted instances left behind
```

`new` takes mods, so an instance and its contents are one command:

```
ender new suite lithium modmenu mr:sodium
```

`ender set <key> unset` puts a setting back to what `ender config` says for every instance. Memory and the window size are each a pair, so unsetting either half unsets both; the game version, loader and game directory take only another value. The Settings page in `ender web` changes ender's own settings, and each instance's Settings on its card changes that instance's.

Mods named on the line are resolved before the instance is created, so a typo leaves nothing behind to clean up, and anything they require comes along with them.

`ender bump 26.4` moves an instance to a new snapshot, re-resolves the loader with it and updates its mods to builds for 26.4, as one change: `ender undo` takes all of it back, the old version and its jars. It first asks where each mod comes from for a build on 26.4, and if any has none, it names them and leaves the instance where it is; `--check` only asks. `--force` moves it anyway and sets each of those mods aside: it stays declared, marked `setAside` in the manifest, is not installed, and `ender info` lists it. Every later `ender update` or `ender bump` asks again and brings back each one that has a build by then. A mod held with `ender hold` is let go as it moves, since the build it was held at is for the version it leaves. A jar on disk or behind a link is not asked, as nothing says which version it fits. If the mods cannot be updated, the instance stays on the version it had.

Deleting an instance keeps its game directory, worlds included: one inside the instance is moved to `kept/` in ender's data directory, and only `ender delete --purge` removes it. `ender kept` lists what is kept and how large, and `ender kept remove <folder>` (or `--all`) clears it.

The game directory is the instance's own by default, but `--game-dir` points at a directory you already have. A working tree is a perfectly good game directory.

`--loader` takes `fabric` (the default), `quilt`, `forge`, `neoforge` or `vanilla`, and each launches with its own loader metadata. A loader ender does not know is refused rather than quietly answered with a vanilla launch.

`ender launch` takes a few more things for the game itself:

```
ender launch --server play.example.net   join a server as soon as the game is up
ender launch --world "New World"         open a world the same way, by its folder in saves/ or its name
ender launch --width 1280 --height 720   the window size
ender launch --dry-run                   print the java command instead of running it
ender launch --no-sandbox                run it this once without the sandbox
```

`--world` opens the world in place of a server set with `ender set server`, and refuses a world the instance does not have, naming the ones it does. `ender info` lists an instance's worlds and the servers in its multiplayer list, and `ender ls --json` gives each client's as `worlds` (`folder`, `name`, `lastPlayed`), `servers` (`name`, `address`) and `joins`, the server it joins unless told; `ender web`'s card launches into any of them.

An instance starts once at a time. A second `ender launch` while the first is still updating, or while its game is open, says so and exits 1 rather than starting another copy that the server would turn away as a duplicate login; on Linux with xdotool it brings the open game's window to the front. Started from a desktop button, with no terminal to read, `ender launch` says the same in a desktop notification that follows the launch through: starting, opening, and a crash if there is one.

## The sandbox

On Linux the game runs inside a [bubblewrap](https://github.com/containers/bubblewrap) sandbox, so a malicious mod that got past `ender scan` cannot read or change the rest of your home folder directly. It is not a wall around everything: what it leaves open is below. Inside it the game sees:

- its own game folder, the only place it can write, and the skins the game caches
- ender's libraries, game versions, assets and Java, read only, and a natives folder of the instance's own, so nothing a mod unpacks there reaches another instance
- the system's own folders read only (`/usr`, `/etc`, `/opt`, `/sys`, `/run/udev`), the GPU's device nodes, the input devices in `/dev/input` so a controller works, and the X11, Wayland, PulseAudio and PipeWire sockets it draws and plays sound through
- the network, for servers, skins and signing in

The rest of your home folder is an empty one that is gone when the game closes: browser profiles, `~/.ssh`, Discord, other launchers' accounts and ender's own `accounts.json` are not there. The game has its own process namespace, so it cannot see other programs or reach their files through `/proc`, and its environment keeps only what it draws, plays sound and reads the locale with, so a token in your shell's environment does not come along. `ender explain` lists what an instance's sandbox gives the game.

`ender launch` says which it is, in one line before the game starts:

```
:: Sandboxed by bubblewrap: its mods write only to ~/.local/share/ender-launcher/instances/survival/game, and the rest of your home folder is hidden from them
!! Not sandboxed: bubblewrap is not installed; "sudo apt install bubblewrap" installs it
!! Not sandboxed: turned off for survival ("ender set sandbox auto -i survival" turns it back on)
```

The setting is `auto`, `on` or `off`, on an instance with `ender set sandbox` and for every instance with `ender config sandbox`; an instance's own wins. `auto`, the default, sandboxes wherever a sandbox can be made: ender first starts the same sandbox with nothing in it, and where bubblewrap is missing or the system will not let it make one, the game launches without, and the line says why and how to install it. `on` launches only sandboxed, and where no sandbox can be made it says why and does not launch. `off` launches without, and turning it off lists what any mod in the instance could then reach. If a sandboxed game crashes, ender says so beside the crash, and `ender launch --no-sandbox` runs it once without, to see whether the sandbox is why.

What the sandbox does not do: a mod still has the network, though not `ender web`, which answers only the page it handed this run's key, kept where the sandbox does not show it; and it has the account the game plays as, whose token the game is started with. It also has the X11 display, which the game draws through: under X11 any program on the display, a mod included, can read the keys typed into every other window and type into them, a terminal among them, and what it types there runs outside the sandbox, as you. On a Wayland session the game is still given XWayland's display, so this reaches the programs that run through XWayland, though not the ones that draw on Wayland directly. The input devices a controller needs are the keyboard's and mouse's too: where your user can read them, as it can in the `input` group, a mod can read every key pressed, whichever window has it, on X11 or Wayland. A server instance runs without one.

On macOS ender has a `sandbox-exec` profile with the same intent, which denies the game the home folder but for its own folder and what ender keeps for it; it is used only when the sandbox is set `on`, until it is seen to start the game on a Mac. It allows everything else, so it does not stop a mod running other programs, such as `open` or `osascript`, which act outside it, and it leaves the version's natives folder writable, which every instance on that Minecraft version loads from: a Mac has no folder of the instance's own to put in its place. On Windows there is no sandbox yet: an AppContainer takes a helper program ender does not have, and the launch line says so.

`ender install` downloads everything an instance needs without launching it. For scripts, `ender ls --names` and `ender account --names` print bare names, one per line, and `ender ls`, `ender info` and `ender account` take `--json`.

## When it crashes

Every launch keeps a copy of what the game printed, in the instance's `launches/` folder (the newest 10), and a line in `launches.jsonl` saying how it ended and which files it left: the game's crash report, and the report Java itself writes when the game dies below Java, `hs_err_pid*.log`. A launch whose update missed something says what in `missedUpdate`. Whenever the game closes on its own, ender notes the mods it had, and every sync that changes them adds an entry to `history.jsonl`.

So a crash ends with ender's reading of it, and `ender crash` says the whole of it:

```
:: survival ended with exit 1 at 2026-12-17 12:06
  A mod crashed as the game loaded it
    mr:sodium 0.6.1, was 0.6.0 at the last good launch
    ender add mr:sodium@0.6.0
  Changed since it last closed on its own, 2026-12-16 20:14:
    ~ mr:sodium 0.6.0 -> 0.6.1
    + gh:me/extra 1.0
```

It knows the messages Fabric, Quilt, Forge, NeoForge, Mixin and Java print for a missing or mismatched dependency, a dependency that loads only on the other side or could not load for another problem, a mod that crashed while loading, a Mixin that failed, two mods that declare they cannot run together (the mod that declared it is the one offered out), the same mod twice, a jar for another loader, a Mixin config or entrypoint a jar does not hold, a mod built for a newer Java, memory running out, a client-only mod on a server, a graphics driver crash, and a crash in Java itself or in native code with no mod's code under it. A loader that names a file rather than a mod is matched to the mod ender installed from that file, and one that names a mod by its display name, as Quilt does, to the jar whose own metadata gives that name; a name two jars share blames neither. Where a message names no mod ender has, or no message is known at all, ender reads which installed jar holds each class in the crash's stack trace, and each Mixin config it names, looking one level into the jars a mod bundles, as Fabric API does; the game's own code, Java's and the loaders' blame no one. Each finding names the mods it blames by where ender has them from, and a command: a mod that changed since the last good launch goes back to the build that worked, one that did not is offered out. A game the system killed, as Linux does when memory runs out, is said to have been killed rather than to have ended with exit 137.

`ender crash --share` tells the index which mod crashed, so its page can warn other players once enough of them have seen the same. It files a public issue on the index as the GitHub account ender signs in with, as `ender submit` does, and says only the rule that matched, the blamed mods ender installed with their builds, and the Minecraft, loader and ender versions: no log, no path, no other mod. Only a crash in a mod's own code or build is told: one that crashed while loading, a Mixin that failed, code it called that is not there, a crash that went through its code, or a broken jar. A crash that comes from how the instance is put together, such as a missing dependency, a jar for another loader, the same mod twice or the wrong Java, sends nothing, nor does one that blamed no installed mod, such as a graphics driver crash. `ender config shareCrashes true` shares each crash as it happens; it is off unless you turn it on.

`ender suggest` tells the index which of an instance's mods really complement each other, so their pages can point other players to them. When you close the game after 50 hours in an instance, and again after 100, ender asks: it lists the mods you play together that are not yet affiliated, leaving out libraries (anything another mod there needs, or that you did not add yourself), mods the index does not list, and pairs declared to go together through `suggests`, `recommends` or an optional dependency. Two mods by one author can be suggested together. The list comes in the order your word helps most: first the mods the index knows least goes with anything, last those that already go with everything, ranked by how many other mods in the list share their author, how many relations the index holds for them, their stars, and how many packs install them. It shows the first 12; `--all` shows the rest. The instance's card in `ender web` asks the same at 50 and 100 hours, with a box for each, until you pick or say not now (`ender suggest --dismiss`), and shows nothing of it otherwise. Nothing is sent unless you pick, and you can pick at any time, not only when asked: `ender suggest -i <name> 1 3` names two or more by number or name, and files a public issue on the index as the GitHub account ender signs in with, saying only those mods' keys and the most hours you had played, as a mark (10, 50, 100 and on) or none before 10. `--json` and `--names` print the whole list for a program to read.

`ender history` lists each sync that changed the mods, with the command that made it and the pack version it took. Both take `--json`, where `ender crash`'s `shareable` says whether `--share` would tell the index anything, and ender web serves them at `/api/instances/<name>/crash` and `/history`.

## Undo

`ender undo` puts an instance's mods back as they were before its newest change in `ender history`: the jars it had, and the parts of its manifest that decide them, which are its mods, the optional ones turned on, the pack it follows, its Minecraft version and its loader. Its memory, account and folders stay as they are. Each mod it declares with no version is pinned at the build put back, so a later sync keeps it there; `ender update` releases those pins as it releases any. A library ender added for another mod is not pinned, so a later sync may move it.

Before every sync, ender keeps each jar the instance has in its `undo/` folder, linked where the disk allows so it takes no more room, and keeps the state before each of the newest 10 changes; a jar none of them had is let go. So an undo works offline: a jar it did not keep is fetched from where it came from, and one it can find nowhere is named with why, left out of the lock, and the undo exits 1. `ender sync` fetches those once their sources answer.

An undo is a change of its own, so `ender undo` again puts back what it undid. `--to 3` steps back over the newest three changes at once. `--check` says what it would put back and from where, the jar ender kept, its source path, or a download, and changes nothing; `--json` says either for a program. A change ender noted before it began keeping what undoing takes says it cannot be undone rather than guessing. While the instance is starting or its game is open, an undo refuses and names it, as its jars are in use; `--check` still answers. ender web serves the check at `GET /api/instances/<name>/undo` and runs the undo as a job at `POST`.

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

Sign in is the Microsoft device code flow, through ender's own app registration, so there is nothing to set up first. ender renews a sign in only through that app: an account signed in through another launcher's, such as one an older ender took over from Prism, plays until its token ends, and then asks for one sign in with `ender account add`; `ender account` marks it. ender shows a short code and a scannable square that opens Microsoft's page on a phone (`--no-qr` leaves the square out); you type the code into that page, and the tokens are kept in the system's credential store: the macOS Keychain, Windows Credential Manager, or the Secret Service (libsecret) on Linux. `accounts.json` keeps only names, uuids and which account is active; tokens an older ender left in it move into the store on the next read. Where there is no store, as on a server with no Secret Service, the tokens stay in `accounts.json` with owner-only permissions, ender says so once and why, and `ender account status` says where they are. No token is printed, nor written into a launch's log or `--dry-run`, nor kept in what `ender crash` reads and shares, nor left in a crash file the JVM writes during a launch, which holds the game's whole command line. The game is not handed the GitHub or CurseForge tokens ender's own environment may hold. A Minecraft token lasts a day and is renewed from the Microsoft one when it goes stale, so signing in is a thing you do once.

Without an account, instances launch offline as `Player`. An offline player's UUID is derived from the name the way vanilla derives it, so worlds and inventories follow the name and a save made under an online account still knows you. A failed sign in is an error rather than a silent downgrade: a token that cannot be renewed is worth hearing about, not quietly swapping you into a game that cannot join anything.

An offline client cannot join a server running `online-mode=true`. For a server this tool manages, `ender server offline` turns that off, and a newly provisioned server is set that way from the start.
