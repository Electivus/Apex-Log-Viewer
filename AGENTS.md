# Repository Guidelines

Apex Log Viewer is a pnpm monorepo: a VS Code extension and the `sf electivus` Salesforce CLI plugin over one private TypeScript core, `@alv/core`.

## Keep it simple

- Do not preserve backward compatibility unless the user asks for it. Remove the old path in the same change, and list what breaks under Breaking Changes in `CHANGELOG.md`. Never delete a user's data.
- Do not preserve complexity just because it already exists. Do not introduce machinery because it looks architecturally impressive. Find the real constraint, then build the smallest model that makes the correct behavior unsurprising.
- "Someone may still use it" needs a number. Count devices in the production telemetry with the queries in `docs/TELEMETRY.md`. The CLI plugin sends no telemetry, so ask the user about CLI features.
- Keep the diff the size of the ask. If it doubles, stop, look for a simpler design and tell the user.

## Hit every surface

The easy mistake is to fix only the path you tested. Before you finish a change, check each of these that it can reach:

- the VS Code extension and the `sf electivus` plugin;
- the panel view and the editor tab of the same webview;
- English and pt-BR text;
- Windows, macOS and Linux;
- the `skills/` catalog, `README.md` and `docs/`, when a command, flag, output or setting changes.

Before you propose a fix, see how the sibling commands, providers and panels handle the same concern. Follow them, or say why not.

## Architecture

`docs/ARCHITECTURE.md` describes the packages and the boundaries between them. Read it before you move behavior across a package. These rules hold everywhere:

- Shared behavior goes in `packages/core`, without VS Code or oclif. The extension calls it in process through its core client, and the plugin through one class per command. The extension never starts the plugin or another command bridge.
- Webview messages and UI-safe DTOs go in `packages/protocol`, without VS Code.
- Only the `sf` CLI reads and writes Salesforce auth.
- Core owns everything under `apexlogs/`, and both products read and write it only through core. Apex logs live in `apexlogs/orgs/<safe-org>/logs/`, and Custom Logs events in the sibling `events/`. Core still reads the older flat `<safeUser>_<logId>.log` files. Build nothing new on them.
- `apexlogs/.alv/sync-state.json` is shared by two products that are released separately. A format change must work with the other product's current release.
- Logs and Tail bind their webviews through the one Webview Session in `apps/vscode-extension/src/provider/webviewSession.ts`. Mount, visibility, replay, retry and disposal belong there, and only `apps/vscode-extension/src/node-test/webviewSession.test.ts` tests them. Snapshots, workflow and errors belong to the providers.
- A CLI flag that Salesforce CLI already has keeps its `sf` spelling, such as `--target-org`.
- `skills/` is the only source of the public Agent Skills. `plugins/electivus-debug/` and the marketplace catalogs are generated from it: run `pnpm run build:agent-plugin` and commit the output.
- `.agents/skills/` holds the skills for working on this repository. Each one needs a relative symlink in `.claude/skills/` and `metadata.internal: true`. Hermes loads them after `hermes skills trust`.

## Write it right the first time

Checks catch these, but late:

- Text a user reads goes through `localize` (host), `Messages` (webview) or a `%key%` (manifest), with pt-BR text. After you change a `localize` call or `scripts/gen-l10n.cjs`, run `pnpm run l10n:write` and commit `apps/vscode-extension/l10n/`.
- Start a program through cross-spawn (`execFileImpl` in the extension host), never a hand-built `cmd.exe /c` line.
- Open an editor webview with `createEditorWebviewPanel`.
- Read an on/off environment variable with `envFlag` from `scripts/env-flag.js`.
- A test waits for the state it asserts, not for a fixed sleep or an elapsed time.

No check catches these, so look for them yourself:

- A `t.x ?? 'English'` fallback, or an untranslated string in a webview `.ts` file.
- A program started with `shell: true` or `exec`, and a truthiness test such as `if (env.CI)`.
- An effect that lists everything it reads but runs again on a change it should ignore.
- A time budget in a test (`maxDurationMs`, `--max-time`) that is too short for setup on a loaded runner.
- A test that came with a fix but also passes on the fix's parent commit. Run it there, and say so in the PR.
- A change to the Windows capture worker that fails on the oldest Node the plugin supports. CI runs only the pinned one.
- Docs, changelog lines or PR text that claim more than the code does now.

When a mistake repeats, turn it into a type, a lint rule or a test whose message says what to do. Add a line to this file only when no check can catch it. An exception to a check goes on the offending line with a reason, an expiry date and the person who approved it.

## Build and test

- Use the Node release in `.nvmrc` and the pnpm version in `package.json`. If pnpm stops with "This project is configured to use", set `pnpm_config_pm_on_fail=download` in the environment. The `--pm-on-fail` flag does not reach nested `pnpm run` calls.
- Run `pnpm install --frozen-lockfile` first in a new clone or worktree. Until then, `pnpm run` fails with `ERR_PNPM_VERIFY_DEPS_BEFORE_RUN`.
- After a code change, run `pnpm run compile` (lint, format check and types) and the tests of what you changed. `pnpm run format` fixes the formatting.
- `package.json` lists every script, and `docs/TESTING.md` says where a new test goes. The suites you need most are `test:core`, `test:protocol`, `test:sf-plugin`, `test:webview`, `test:extension:node` and `test:scripts`. `pnpm test` is the default local run.
- To run one file:
  - Webview: `pnpm run test:webview packages/webview/src/__tests__/logsColumns.test.ts`.
  - Scripts: `node --test scripts/doc-references.test.js`.
  - Core, protocol or plugin: `pnpm --filter @alv/core exec node --import tsx --test test/soql.test.ts`, with the name of the package. The plugin needs `pnpm run build:core` first.
  - Extension, Node only: set `NODE_TEST_GREP` to a test name pattern and run `pnpm run test:extension:node`.
- VS Code tests run on `stable`. Do not switch the default to Insiders to get around an open VS Code window.
- On Windows, start the extension-host suites with `pnpm run` or `node scripts/run-tests.js`. From PowerShell, `bash scripts/run-tests.sh` can resolve to WSL and download the Linux build.

## Real orgs

- To prove a change in the running product, use the `verify-apex-log-viewer` skill. It can lease an org from the shared pool, so always end with its `stop` command.
- Before a real-org E2E run, read `docs/TESTING.md#run-locally`. `SF_DEVHUB_ALIAS` is enough for a local run. CI, the proxy lab and pool administration accept only JWT (`docs/DEVHUB_JWT.md`, `docs/DEVHUB_LOCAL.md`). Once any JWT input is set, never fall back to an alias.
- Pass a spec path to `test:e2e` and `test:e2e:cli`, and check it with `--list`. Without one, they can run the Custom Logs event specs, and each delivery counts against the daily allocation of the `alv-events` org. Publish test events only through `scripts/events-org.mjs`.
- Only CI creates a pool slot's scratch org, because CI cannot delete one that another identity owns. See `docs/SCRATCH_ORG_POOL.md#slot-ownership`.
- To test on Windows from a Mac, use `docs/WINDOWS_LAB.md`. The Azure lab bills until `destroy`.
- For Arch Linux or WSL2, read `docs/E2E_ARCH_WSL.md`. For a corporate proxy, read `docs/TESTING.md#corporate-proxy-lab`.

## Git and pull requests

- Other sessions may be working in this checkout. Commit only the files you changed, and stage them by path. `git add -A`, `git stash`, `git reset --hard`, `git checkout .` and `git clean` reach their work too, so run them only when the user asks.
- Review a pull request without switching branches: use `gh pr view`, `gh pr diff` and `git show <ref>:<path>`.
- Use Conventional Commits, such as `fix(tail): handle missing CLI`. Update `CHANGELOG.md` for a change that users notice.
- In the PR, give the build and test results, and screenshots for a UI change. Right after the problem and the fix, say what gets slower, disappears, changes by default or went untested. If there is nothing to say, add nothing.
- Write a long PR or comment body to a file and pass it with `--body-file`.
- When you watch a PR, wait only for the required checks. `Codex review` is advisory and can stay pending (`docs/CI.md#advisory-codex-review-status`).
- Never commit tokens, org data, or `*.log` and `*.txt` files. Keep logs under `apexlogs/`.

## Releases

Follow `docs/PUBLISHING.md`. The extension and the CLI plugin are released separately. An even minor version of the extension is stable, and an odd one is a pre-release. The notes of a stable release cover everything since the previous stable release, including what already shipped in pre-releases.

## Agent skills

- Before you create, read or change an issue or PR, read `docs/agents/issue-tracker.md`.
- Before you apply a triage label, read `docs/agents/triage-labels.md`.
- Before you name a domain concept, read `docs/agents/domain.md`. This repository has no glossary or ADRs yet.
