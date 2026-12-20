# Getting started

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

Each checks the download against the release's sha256 before installing it. Every file in a release also carries a signed record of the GitHub Actions run that built it from this repository: `gh attestation verify <file> -R fatlard1993/ender-launcher` checks one. The two scripts also add an Ender icon to the app menu (`ENDER_DESKTOP=0` skips it; with Homebrew, run `ender desktop`; Scoop adds its own to the Start menu), and `ender desktop remove` takes it away. On Linux and Windows the icon comes with ender opening `ender://` links, as the index's Open in ender button makes: `ender open <link>` shows that mod's or pack's page in `ender web`, starting it if it is not running, and nothing is installed until you press Install there. The Windows installer registers them too; macOS hands such a link to an app in a way Ender.app cannot read yet. When the install folder is not on your PATH yet, the script prints the line that puts it there. `ender upgrade` brings an installed ender up to the newest release, checked against the sha256 the release lists; one Homebrew or Scoop installed is left to `brew upgrade` or `scoop update ender`, and one from a `.deb` or `.rpm` is brought up to date by installing the newer release's package the same way.

Then make an instance and play it:

```
ender new survival
ender launch
```

With no flags, `ender new` is the newest release on the newest stable Fabric loader, and the first instance you make is the one later commands act on. The game plays offline until you sign in with `ender account add`; see [Accounts](instances.md#accounts).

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

To browse mods rather than name them, `ender web` opens the [index](https://fatlard1993.github.io/ender-index/) in your browser with your instances beside it: pick one, and each mod says whether it is installed, with a button to add or drop it. Its Instances page makes instances from a list of mods or from a pack, updates, launches and deletes them, and publishes one as a gist; what takes a while shows ender's progress as it goes, and a launch reports how the game ended. A release carries the index's pages inside it; the mods themselves load live. It serves `http://localhost:7460` (`--port` for another), and answers only pages it served itself and handed the key it makes each time it starts, in the address it opens: a page opened from another address, or from an earlier run, can show mods but not change an instance, and says to run `ender web` again. A second `ender web`, `ender open` and the Ender icon open it with the key. `--until-idle`, as the Ender icon runs it, stops once no page has been open for a while and nothing it started is running.
