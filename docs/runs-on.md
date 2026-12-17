# What ender runs on

- **Systems:** each release is built for Linux on x64 and arm64, macOS 13 or later on Intel and Apple silicon, and Windows on x64. The tests run on all three systems on every push.
- **Loaders:** ender installs vanilla, Fabric, Quilt, Forge and NeoForge, and reads mods' metadata for each. The tests cover reading mods, packs, accounts and sync; they do not install a loader or start the game, which need Mojang's and the loaders' own servers.
- **Minecraft:** there is no version floor. Before 1.19 a version's native libraries ship as jars, which ender unpacks; see [Older versions](#older-versions). Each version gets the Java it names; see [Java](#java).
- **Played:** what ender's author plays on it is Minecraft 26.3 with Fabric, as a client and a server, on Linux. Other versions, loaders and systems are built and tested as above, not played day to day.
- **Unsigned:** the macOS and Windows apps are not signed, which costs a yearly fee, so each system warns before opening one the first time. Signing them is the first thing donations go to.
- **`ender` in a Mac's Terminal:** Add ender to Terminal links Ender.app's own binary into `/usr/local/bin`, so every account on the Mac runs it as `ender`, and whoever can replace Ender.app can change what that command does, as with any app installed for one user.

## Java

Every Minecraft version names the Java runtime it was built against, and ender takes that seriously rather than reaching for whatever is on the PATH.

```
ender java                   managed runtimes, what is on this machine, what Mojang publishes
ender java install <name>    fetch one ahead of time
```

The order is: an explicit `javaPath`, then a runtime ender already manages, then a local JDK whose major matches exactly, and only then Mojang's own runtime for that version, fetched on the spot. That means a machine that already has the right Java downloads nothing, while a version whose major is missing still gets the runtime it expects instead of a nearby one pressed into service. Launching a 1.16.5 instance on a machine with only Java 25 installs `jre-legacy` and uses it.

Runtimes are identified by asking each binary its version rather than by reading its path, because paths lie, and the answer is cached against the binary's mtime so an in-place upgrade is noticed. `ender config manageJava false` turns the fetching off and keeps discovery.

## Older versions

Since 1.19 the game unpacks its own native libraries out of the classpath, and ender only has to make the directory. Before that, natives ship as jars the launcher is expected to unpack, so ender unpacks them. Both shapes are handled, and there is no version floor.

## Caches

Libraries and assets are shared across instances, under `~/.local/share/ender-launcher`. On the first install, any file another launcher already has is hardlinked rather than downloaded, so adopting a Prism setup costs close to nothing in either bandwidth or disk. Set `ENDER_HOME` to put everything somewhere else.
