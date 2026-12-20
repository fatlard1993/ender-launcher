# Mods

```
ender search backpack        the index, Modrinth and CurseForge, narrowed to the active instance
ender add lithium cf:jei     add and install
ender drop lithium           remove from the manifest and from disk
ender sync                   make mods/ match the manifest
ender update                 move to the newest compatible builds
ender hold sodium            keep a mod at the build it has through every update
ender scan [jar|mod]         what installed mods, or any jar, can reach
```

Fabric is the default loader; `--loader` picks Quilt, Forge, NeoForge or vanilla instead. Fabric API is not added for you, because it is not always wanted (Sodium and Lithium declare no dependencies at all) and because anything that does need it names it as a dependency, which ender follows on its own.

A mod is written one of these ways:

| Written                                         | Source                       |
| ----------------------------------------------- | ---------------------------- |
| `lithium` or `lithium@<tag>`                    | the index, by mod id         |
| `CaffeineMC/lithium` or `gh:CaffeineMC/lithium` | a GitHub release             |
| `cb:owner/repo` or `gl:group/project`           | a Codeberg or GitLab release |
| `modrinth:sodium@0.5.8` or `mr:sodium`          | Modrinth, optionally pinned  |
| `cf:jei` or `curseforge:jei@<file name>`        | CurseForge                   |
| `./build/libs/mod.jar`                          | a jar on disk                |
| `https://example.com/mod.jar`                   | a direct download            |

A bare name is a mod id, and it is looked up in the index: the repository, on GitHub, Codeberg or GitLab, whose own jars declare that id. `ender add lithium` says `lithium is gh:CaffeineMC/lithium` and declares that. A name the index does not know is refused rather than looked for elsewhere, and the refusal names the `mr:` and `cf:` spellings that reach Modrinth and CurseForge. Any jar can declare any mod id, so a name is only taken to mean a repository with at least 50 stars; one claimed only by newer or unknown repositories is refused too, and `ender search` lists them for you to name the one you mean as `gh:owner/repo`. Sodium is the common case today: its source is on GitHub, but its recent releases carry no jars, so `ender add sodium` says it has nothing for the instance and names `mr:sodium`. A jar whose own metadata gives no game version is judged by the `mc<version>` in its file name, and without one is taken only from a repository that never declares a version on any jar, as a library that runs everywhere does; an old build is never installed on a guess. Entries already in a manifest keep the source they were declared with.

Required dependencies come along unless you pass `--no-deps`.

## Mods you are writing

A path naming a Gradle project is a mod source in its own right, not just a jar:

```
ender add ../minecraft/pandorical
ender sync --build          # rebuild every project-sourced mod, then deploy
```

The version comes from the project's `gradle.properties` at every sync, so a rebuild is picked up with no manifest edit and the previous jar is removed. That is the whole reason to point at the project rather than at a jar: a path with a version in it goes stale the moment you bump it.

The jar itself is found by its version rather than by its name, because the name is not derivable: some projects set `archives_base_name`, some compute it from `mod_id`, some append the author. What holds across all of them is that a jar ends with its version, and that `-sources` and `-testsupport` put their classifier after the version rather than before. `build/libs` keeps every version ever built, so the declared one is picked exactly rather than the newest file.

A project built against a different game version than the instance is refused rather than deployed, and a version that was never built says so instead of silently installing an older jar. `--build` runs the project's own `gradlew` first; without it, nothing is built behind you.

## Mods with no built release

A repository the index lists only by its source, with no jar on its releases, installs by building it: `ender add gh:owner/repo --build` downloads the zip of the commit the index read and runs its own gradle wrapper with a JDK of the Java its game version runs on, then keeps the jar. That runs the project's build scripts on your machine with your permissions, so it happens only once you allow it by name with `--build`. ender remembers the allowance together with the build scripts it covered: the wrapper, every `.gradle` and `.gradle.kts` file, `gradle.properties`, the `gradle/` folder, `buildSrc`, `build-logic` and any build `settings.gradle` includes. A later commit whose scripts are the same builds without asking. One whose scripts changed is held: ender names each script added, changed or removed, keeps both versions, and prints the `git diff --no-index` line that compares them; `--build` again allows the new ones. In `ender web`, a job a held build stopped says which scripts changed, shows the diff, and offers to allow them, asked twice, then runs the job again. Without it, ender says the mod has only its source, and names the line that allows building it.

## The manifest

The manifest is the file, and `ender add` is only a way of editing it. Instance state lives in `instances/<name>/instance.json`:

```json
{
	"format": 1,
	"name": "suite",
	"minecraft": "26.3",
	"loader": { "type": "fabric", "version": "0.19.5" },
	"gameDir": "/home/you/Projects/minecraft-client",
	"mods": [
		{ "source": "modrinth", "id": "fabric-api", "version": "0.160.6+26.3" },
		{ "source": "curseforge", "id": "jei" },
		{ "source": "github", "id": "FabricMC/fabric", "asset": "fabric-api" },
		{ "source": "local", "path": "../minecraft/pandorical/build/libs/pandorical-15.3.1.jar" }
	]
}
```

Edit it by hand and run `ender sync`. `format` is the version of the instance's files, this one and its lock below, as `config.json` names its own: fields are added without raising it, an instance from ender 0.3 or before has none and is read as it is, and one a newer ender wrote is read with a line saying to upgrade. An entry without a `version` floats; one with a version stays put until `ender update` releases it. `ender hold <mod>` pins a mod at the build installed and marks it `hold`, which every update leaves alone; `ender hold --release <mod>` lets the next update move it, and `ender hold` alone lists what is held (`--json` for a script). A mod a pack names is held the pack's way instead, with `ender add mr:sodium@0.6.0`, which keeps a pin over the pack's through its updates.

Floating means the newest **release** built for the instance's game version and loader, not simply whatever the source listed first. A stable release wins over a newer alpha, because "latest" almost never means the prerelease that landed this morning. When a version is new enough that nobody has cut a release yet, the best channel actually published is used, so a fresh snapshot still resolves. `--pre` on `add`, `new`, `sync` or `update` drops that preference and takes the newest of anything, and naming a version explicitly always wins outright.

Alongside it, `instance.lock.json` records what was actually installed, including whatever checksum the source published, if it published one. That is what makes removal safe: **sync only deletes files a previous sync put there.** A jar you dropped in by hand is reported and left alone, every time.

## CurseForge without a key

CurseForge works with no API key at all. Their project pages are behind Cloudflare and answer a scraper with 403, but two things are reachable: their own site API lists a project's files, and a public mirror turns a slug into a project id. A file's download url is then derived from its id.

That derivation is exact and unforgiving. The remainder is not padded, so file `8880075` lives under `8880/75` and `8880/075` is refused; the name must be percent-escaped, so a literal `+` is refused where `%2B` is served, and `+` is ordinary in a Fabric jar name. Both rules are pinned by tests against real files.

What you give up without a key is a checksum, because the keyless route publishes none. Those downloads are checked against the length the source declared, which catches a truncated body or an error page but is weaker than a hash: a key restores the hash. Nothing is ever installed with no check at all. There is also no keyless search, because CurseForge publishes none, so `ender search --source curseforge` looks the query up as an exact slug and says so.

Setting `ender config curseforgeKey <key>` with a key from [their console](https://console.curseforge.com/) switches to the official API, which restores search, checksums, and declared dependencies.

## GitHub releases

`ender add gh:owner/repo` takes a mod straight from the releases of the repository its source lives in; `@tag` pins one.

Repositories on GitHub, Codeberg and GitLab that ship jars in their releases are crawled every hour by [ender-index](https://github.com/fatlard1993/ender-index), which reads each jar's own metadata and scans what its code can reach. `ender search` searches that index, and only lists repositories whose jars declare a loader and game version the instance can use. Each hit says which loaders it ships for and what its newest release can reach, and says so when one of its releases was changed after it was published.

A repository the index has crawled resolves from it. The release is the one whose jar declares the instance's loader and game version, read out of the jar rather than guessed from its name, so one release carrying fabric and neoforge jars side by side hands over the right one. The download is checked against the sha256 the index computed. Dependencies come along through the index too: each mod id a jar requires is found as a repository's own mod, or else as one bundled in a release (Fabric API is forty-four modules in one jar), and anything the jar already carries inside itself is not fetched again. A required id the index does not know is said, not dropped, and so is one claimed only by a repository with fewer than 50 stars and a different owner from the mod requiring it: an author's own library is trusted by their other mods, but a stranger's claim to a mod id is not installed unasked. A jar the index lists as known bad is refused.

A repository the index has not crawled, or whose watched releases do not fit, resolves from the GitHub API instead. The newest release that ships a jar is taken. Recent release assets carry a sha256 digest and are verified against it; older ones fall back to the declared length like any other source. Picking the jar takes some care, because a Gradle release usually ships the artifact alongside its sources and javadoc. Those are skipped, then a jar naming the loader wins, then one naming the game version, then the shortest name, which is the plain artifact rather than a variant. When a release ships several real jars, an `asset` pattern in the manifest entry settles it, and the error tells you what the release actually contains.

`cb:` and `gl:` mods resolve only through the index, since ender asks no Codeberg or GitLab API directly; one the index has not crawled says so, and names the line that would get it crawled. Dependencies cross hosts freely: a Codeberg mod requiring Fabric API gets it from GitHub.

`ender config index <url or directory>` points at another index, such as a local checkout's `data` directory, and that address is read as it is. Without one, ender asks the published index's `index.json` where its data is served each run, and reads it there, so the data can move to another host without a new ender; the last address named is remembered for when that manifest cannot be read.

Unauthenticated GitHub allows sixty requests an hour. `ender config githubToken <token>` raises that, kept in the system's credential store as a sign in is, `GITHUB_TOKEN` is read if set, and otherwise the `gh` CLI is asked for its own token. `ender config githubToken -` reads the token from stdin instead, which keeps it out of the shell's history and out of sight of other programs; `curseforgeKey` takes `-` the same way, and `ender web`'s Settings sends both like that. Reading the index spends none of them.

## What an update can reach

When a sync replaces a downloaded jar, whether by `ender update` or by a floating entry moving on, the jar it replaces is read before the new one lands, and the two are compared. Anything the new one can reach that the old one could not is said, one line each:

```
!! github:SwordfishBE/TravelBag 1.0.4 gained network since 1.0.3: net/travelbag/util/ModrinthUpdateChecker.class (java/net/http/HttpClient.send, ...)
!! github:SwordfishBE/TravelBag 1.0.4 names a new host since 1.0.3: api.modrinth.com in net/travelbag/util/ModrinthUpdateChecker.class
```

The capabilities are `exec`, `classloading`, `native`, `network` and `unsafe`, read from the classes themselves, nested jars included, by the exact methods they call. That includes the routes that skip the obvious calls: native code through Java 22's `java.lang.foreign`, JNA or LWJGL's loader, connections through Netty, which Minecraft provides, servers that accept connections, and agents that attach to the running game. A jar that looks classes up by name anywhere, with `Class.forName`, a class loader's `loadClass` or `Lookup.findClass`, is also held to the classes its strings name anywhere, plainly or as an array or descriptor: a name says nothing of the method, so `"java.lang.Runtime"` counts as everything Runtime could reach, `exec` and `native`. What this does not see: a name built or decrypted at run time, one kept in a resource file, and a lookup made only through `Method.invoke` or a method handle, with no `forName` in the jar. A capability the mod already had is not news, so an update checker that was there last version stays quiet. A jar can also gain classes nothing can read, which is reported the same way.

The scan also warns of what can go either way, a gain in any of which is said too: a chat `webhook`, reading Minecraft's `session` token, naming a place that starts programs with the computer (`persistence`), the `clipboard`, a jar or class `hidden` under another file's name, a mod's entry point reaching any of the capabilities in its static `initializer`, which is where fractureiser's first stage sat, and an archive two zip readers would read differently (`zip`). Each finding names the method that makes the call.

One finding is not evidence but an alarm: code naming where other programs keep logins, such as Discord's token store, a browser's saved passwords, a wallet, Telegram's or Steam's session, or another Minecraft launcher's accounts. No mod has a reason to, and stealing those is what Minecraft malware is for, so every jar a sync installs is checked for it, and one that names them is not installed; the build it was to replace stays. If you are sure of it, run the same command again with `--trust`, which allows that jar alone, by its hash, so a later build is asked about again. The refusal ends with that hash, as `[sha256:...]`; ender web finds it there and offers to trust the jar beside the instance, then installs it by syncing the instance the job was for.

A first install has nothing to compare against, so `ender scan` answers the same question directly: with no arguments, one line for every jar in `mods/`, hand-placed ones included; given a jar path or an installed mod, the classes and calls behind each finding, the hosts its strings name, and the version of the scanner that read it; and for a mod installed from a repository, its author's explanation of a finding, when the index has one. `--json` prints the findings whole, for scripts. [What each finding means](https://fatlard1993.github.io/ender-index/findings) is on the index.

Apart from that alarm, this is evidence, not a verdict, and the sync still succeeds. What it is for is the case where a mod you trust is quietly replaced: an author's account taken over and a payload slipped into a real release, which is how fractureiser spread. A rendering mod that suddenly loads classes from a URL is worth hearing about before you launch it. Jars you built yourself, and jars on disk, are not compared.
