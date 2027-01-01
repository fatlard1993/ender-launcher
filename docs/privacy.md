# Privacy

This covers ender, the launcher: its command line, `ender web`, and its installers. ender has no analytics, no telemetry and no advertising, and its author runs no server that it reports to. What it knows about you stays on your computer, except for what the services below need to do what you ask, and what you choose to publish.

## What ender keeps on your computer

- **Microsoft sign-ins.** The tokens that sign you in, kept in the system's credential store: Windows Credential Manager, the macOS Keychain, or the Secret Service (libsecret) on Linux. Where there is none, or it will not take them, they are kept in `accounts.json`, set to be readable only by you, and ender says so. ender never sees your Microsoft password: you type it into Microsoft's own page.
- **Accounts.** Each account's Minecraft name and id, and which one is active, in `accounts.json`.
- **A GitHub token**, if you give ender one, in the same credential store, or in `config.json` where there is none. Without one, ender uses `GITHUB_TOKEN` or asks the `gh` command for its token, and does not save it.
- **A CurseForge key**, if you give ender one, in `config.json`.
- **Your instances.** Their mods, settings, worlds and servers, how long you have played each, the history of their changes, and the logs and crash reports of recent launches.
- **Caches** of what it downloaded, and logs of what `ender web` ran.

Settings and accounts are in `.config/ender-launcher` in your home folder, and the rest is in `.local/share/ender-launcher`, unless `ENDER_HOME`, `XDG_CONFIG_HOME` or `XDG_DATA_HOME` says otherwise.

If you run a server that sleeps, ender sees the name and network address of whoever joins, and prints some of them where the server runs. It sends them nowhere. The game keeps its own logs and player lists.

## What ender sends, and to whom

Every service ender contacts sees your network address, as any website does, and most requests name ender and its version. Beyond that:

- **Microsoft, Xbox Live and Minecraft's services**, when you sign in and when a sign-in is renewed: the tokens that sign you in. They answer with your Minecraft name and id.
- **Mojang, the mod loaders' own sites and Adoptium**, for the game, its loaders and Java: which files and versions are wanted.
- **GitHub, Codeberg and GitLab**, for the index of mods, mods, packs and ender's own releases: which ones are wanted. Requests to GitHub's API carry your GitHub token when ender has one. With one, `ender web` can also read your GitHub name, organizations and stars, to show them to you, and after some hours of play ender checks whether you have starred it before suggesting that you do.
- **Modrinth**: what you search for there, the mods you ask for, and checksums of mod files, to tell which mods they are.
- **CurseForge, and CFWidget, a public mirror of it**: what you search for there and the mods you ask for. Your CurseForge key, if you set one, goes only to CurseForge.
- **Other addresses** that a mod, a pack or your settings name, for the files they point to.

`ender web` is a page served by your own computer, to your own computer. Your browser loads the pictures and documents on a mod's page from wherever its author keeps them, so those hosts see your network address too.

## What you can choose to publish

These are public, or readable by anyone with the link, and are made as your GitHub account. None happens unless you ask for it or turn it on:

- **Crash reports** to the [ender index](https://github.com/fatlard1993/ender-index): the kind of crash, the mods blamed and their versions, and the versions of Minecraft, the loader and ender. No log and no file path. `ender config shareCrashes true` sends one for each such crash; it is off by default, and `ender config shareCrashes false` turns it off again.
- **Suggestions and requests** to the index: the mods or pack you named, and for a suggestion a rounded count of hours played.
- **Packs** shared as a GitHub gist: the pack's name and what it installs. A secret gist is unlisted, but anyone with its link can read it.
- **Stars** you give from `ender web`.

Reports, suggestions and requests are public GitHub issues that show your GitHub name. The index counts them to show on its pages.

## The game and its mods

Minecraft, the mods you install and the servers you join are other people's software, with their own privacy practices. ender starts the game with your account's Minecraft token, which the game needs to play online, and mods run inside the game. Microsoft's handling of your account is covered by the [Microsoft Privacy Statement](https://privacy.microsoft.com/privacystatement), and GitHub's by the [GitHub Privacy Statement](https://docs.github.com/site-policy/privacy-policies/github-privacy-statement).

## Removing it

- `ender account remove <name>` forgets an account and its sign-in. To withdraw ender's access at Microsoft as well, remove it from the apps with access in your Microsoft account's privacy settings.
- `ender config githubToken unset` and `ender config curseforgeKey unset` forget those keys.
- Uninstalling ender leaves your sign-ins, settings and instances in place. Remove accounts and keys first, then delete the two folders above. That deletes your worlds as well.
- What you published is on GitHub: you can delete a gist there, and ask for an issue to be removed from the index.

## Changes and questions

A change to this policy is a change to this file, and its [history](https://github.com/fatlard1993/ender-launcher/commits/main/docs/privacy.md) shows each one. Ask questions in [an issue](https://github.com/fatlard1993/ender-launcher/issues), which is public, so leave out anything private.
