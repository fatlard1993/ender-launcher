# Stability

From 1.0, a release in the same major version will not break:

- **The commands and their flags** as `ender help` lists them: none is taken away or changes what it does. New ones are added.
- **What `--json` prints**, from `ender ls`, `info`, `optional`, `scan`, `submit`, `support`, `account ls` and `export --gist`: fields are added, never taken away or changed in meaning.
- **The pack format**, `ender.pack.json`, which names its `format`: fields are added without raising it, a change an older ender would misread raises it, and ender reads every format before its own.
- **An instance's files and `config.json`**, which name their `format` the same way: an ender reads every instance and config an older one wrote.
- **The index's data**, which keeps [its own promise](https://github.com/fatlard1993/ender-index/blob/main/docs/stability.md).

What may change in any release, said in its notes:

- **`ender web`'s API**, under `/api/`. It serves the index's pages that ship inside the same ender, and nothing else is meant to call it.
- **Output for people**: the wording of the lines ender prints without `--json`.
- **Caches** under `~/.local/share/ender-launcher`, and how ender picks among mods claiming the same id.
- **What the scanner finds**: new findings are added as it learns to read more.

Until 1.0, a 0.x release may change any of these, and its notes say which.
