# Source

This folder is a copy of the [`statechart` skill](https://github.com/Electivus/pstack-claude/tree/decc2d1f7c971caf111a18721a71b72a3aa12414/plugins/pstack/skills/statechart) of `Electivus/pstack-claude` at commit `decc2d1f7c971caf111a18721a71b72a3aa12414`. That repository is a fork of `michael-denyer/pstack-claude`, which ports the `pstack` plugin of `cursor/plugins`. `LICENSE` is its MIT license.

Differences from the source:

- `SKILL.md` has `metadata.internal: true`.
- The source's test suite, the `test` folder under `scripts`, is left out. The `test` script, the `fast-check` dependency and `bun.lock` serve only that suite, so nothing here installs or runs them.
- `LICENSE` comes from the root of the source repository, and this file is new.

To change this copy, edit it here and add the change to this list. Prettier and ESLint skip the folder, so that the code stays comparable with its source; `pnpm run check-types` checks it.
