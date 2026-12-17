# Instances and accounts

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

`ender bump 26.4` moves an instance to a new snapshot and re-resolves the loader with it, which is the whole of what a version bump takes. It first asks where each mod comes from for a build on 26.4, and if any has none, it names them and leaves the instance where it is; `--check` only asks, and `--force` moves it anyway. A jar on disk or behind a link is not asked, as nothing says which version it fits.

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
