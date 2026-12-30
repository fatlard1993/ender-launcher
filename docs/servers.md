# Servers

```
ender new world --server --minecraft 26.3
ender server provision       fetch or install the server for its loader
ender server start           run it in the foreground
ender server sleep           put a running server to sleep now
ender server wake            wake a sleeping server without joining it
ender server notice          hold a stopped server's port and tell players why it is down
ender server offline         set online-mode=false
ender server status          version, port, online-mode, what is installed; --state prints one word
```

`ender launch` starts a server instance the same way `ender server start` does. `ender server start --update` takes new releases each time it starts. Mods sync into a server instance exactly as they do into a client one, and every loader that can launch a client can also run a server:

| Loader          | How its server is built                                       |
| --------------- | ------------------------------------------------------------- |
| fabric          | its bootstrap jar, which fetches the rest itself              |
| quilt           | its own installer                                             |
| forge, neoforge | their own installer, started from the argument file it writes |
| vanilla         | Mojang's server jar                                           |

Fabric is the only one that ships a jar you can simply run. Quilt publishes a server profile but no bootstrap to run it with, and Mojang's server download has been a bundler since 1.18 whose own libraries live inside it, so assembling that by hand reproduces work the installers already do correctly. They are asked instead.

## Sleeping while nobody is on

```
ender set sleepAfter on      sleep once empty for 2 hours
ender set sleepAfter 45m     or for any other time: 30m, 3h
ender set sleepAfter off     never sleep, which is how a server starts out
```

A server that sleeps gives its memory back while nobody is on. `ender server start` stays running and keeps the server's port the whole time: it stops the game once it has been empty long enough, answers for it while it is asleep, and starts it when somebody joins. The setting takes hold the next time you start the server.

Asleep, the server is in the multiplayer list with its own name, icon and version, and the line "Sleeping, join to wake it". Looking at the list never wakes it. Joining does, and the player is told how long to wait, going by the last few starts: "The server is starting. Come back in about 40 seconds." If the game should be ready within 20 seconds, the player stays on the connecting screen and goes straight in instead. So whoever comes back a little early is let in too.

A player who arrives while the server is stopping is told the same, and the server starts again once it has saved. It is never stopped with anybody on it or logging in.

**Sleeping now.** `ender server sleep` puts a running server to sleep without the wait, for a night nobody is coming back to. It is the same sleep: the game saves and stops, the list says so, and a join wakes it. The command waits until the server is asleep. It works on a server that was started with `sleepAfter` set. With anybody on or joining it changes nothing and says who; `--force` sleeps anyway and disconnects them. If somebody joins while the server is stopping, it starts again for them, and the command says so and fails.

**Waking without joining.** `ender server wake` starts a sleeping server, so it is up before anybody comes, and waits until players can join. One that is still stopping starts again once it has saved. A wake from the command line is never made to wait, and counts against nobody. If nobody joins, the server sleeps again after the usual time.

**Who can wake it.** With the whitelist on, the players on it and the operators. Without one, those and anybody who has joined before. Anybody else is told the server is sleeping, and can join once it is up. On a server nobody has joined yet, anyone can wake it. `ender set wokenBy anyone` lets anyone wake it always. A name that wakes it twice in a row without anybody staying, for as little as 15 seconds, has to wait 10 minutes for the next, then 20, up to 2 hours. Names are not proof on a server with `online-mode=false`: somebody who knows a player's name can wake it with that.

**Updates.** Each wake is a start like any other, so `ender server start --update` takes new releases then as well, and the wait players are told includes it.

**When a start fails**, `ender server start` ends with an error, as it does without sleeping, for systemd or whatever runs it to act on. The next start's line in the list is "Its last start failed, trying again", never "Sleeping". For a server you leave down, `ender server notice <name> "Down until Sunday"` holds the port and tells the list and anybody joining; stop it before you start the server.

**For scripts**, `ender server status --state` prints one word: `starting`, `up`, `stopping`, `asleep` or `closed` (a notice) from ender's own server start, `running` for a game started without sleeping, or `stopped`. Whatever talks to the server over RCON finds nobody there while it sleeps.

Some things to know before you turn it on:

- The game listens on a port of its own, a new one each start, and players reach it through ender on `server-port`. Keep a firewall in front of the machine's other ports, as you would anyway.
- On Linux the game sees each player at an address of the form 127.x.y.z, always the same one for the same player, so banning by address inside the game still bans one player. ender prints which real address each stands for, unless `log-ips` is false. Real addresses in `banned-ips.json` are refused by ender itself. On macOS the game sees everybody at 127.0.0.1, so do not ban by address there.
- A mod with a port of its own, such as voice chat or a web map, is only there while the server is up. Simple Voice Chat set to share the server's port needs a port of its own.
- It does not work on Windows, or with `prevent-proxy-connections=true`. The server then runs without sleeping, and says so.
