# Servers

```
ender new world --server --minecraft 26.3
ender server provision       fetch or install the server for its loader
ender server start           run it in the foreground
ender server offline         set online-mode=false
ender server status          version, port, online-mode, what is installed
```

`ender launch` starts a server instance the same way `ender server start` does. `ender server start --update` takes new releases each time it starts. Mods sync into a server instance exactly as they do into a client one, and every loader that can launch a client can also run a server:

| Loader          | How its server is built                                       |
| --------------- | ------------------------------------------------------------- |
| fabric          | its bootstrap jar, which fetches the rest itself              |
| quilt           | its own installer                                             |
| forge, neoforge | their own installer, started from the argument file it writes |
| vanilla         | Mojang's server jar                                           |

Fabric is the only one that ships a jar you can simply run. Quilt publishes a server profile but no bootstrap to run it with, and Mojang's server download has been a bundler since 1.18 whose own libraries live inside it, so assembling that by hand reproduces work the installers already do correctly. They are asked instead.
