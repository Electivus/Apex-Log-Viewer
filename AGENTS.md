# Repository Guidelines

## Scope

Apex Log Viewer is a pnpm monorepo: a VS Code extension and the `sf electivus` Salesforce CLI plugin over one private TypeScript core, `@alv/core`. `docs/ARCHITECTURE.md` describes the boundaries between them.

- This file defines guidance for the whole repository.

## Rules and what enforces them

Each rule here comes from a mistake agents made more than once. When a reviewer corrects a mistake, fix it and add its rule. If the rule is already here and nothing enforces it, that is a repeat: in the same change, enforce it with a structure, type, lint or check that fails, and update this row. Remove a row once its mistake can no longer be written. Exceptions go on the offending line with a reason, an expiry date and the approving person.

| Rule                                                                                                                                                                   | Enforced by                                                                                                                                                                                                                                                                                              | Past mistakes                                                               |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Every tracked `.ts`/`.tsx` file is type-checked.                                                                                                                       | `scripts/check-types.mjs` in `pnpm run check-types` and `compile`: fails on a file no project includes.                                                                                                                                                                                                  | #1298, #1473                                                                |
| Every tracked JavaScript and TypeScript file is linted, and each typescript-eslint rule applies to every TypeScript file. JavaScript has no undefined or unused names. | `scripts/lint.mjs` in `pnpm run lint`, except `plugins/`, `statechart/` and the lint fixture that `eslint.config.mjs` ignores; `scripts/eslint-type-aware.test.js` checks every other tracked file has a config and no typescript-eslint rule is weaker in one TypeScript file than in another.          | #671, #1604, #1608, #1633, code-quality alerts                              |
| TypeScript imports are used.                                                                                                                                           | GitHub Code Quality reports unused imports on pull requests. Local lint does not check TypeScript imports for use.                                                                                                                                                                                       | #1695                                                                       |
| A Custom Logs login job carries the proxy and CA settings it needs without writing proxy credentials to disk.                                                          | `packages/sf-plugin/test/customLogService.test.ts` and `packages/sf-plugin/test/customLogWindows.test.ts` check the worker environment and refusal of proxy credentials.                                                                                                                                 | #1695                                                                       |
| A delayed Windows worker cannot capture through a replacement login shortcut.                                                                                          | `packages/sf-plugin/test/customLogWindows.test.ts` replaces the job during startup and checks that the old worker exits without capturing.                                                                                                                                                               | #1695                                                                       |
| A legacy Windows stop reads only the Shell Link arguments, at their byte offset, and accepts a case-only path change only for the same job file and ID.                | `packages/sf-plugin/test/customLogWindows.test.ts` covers a running job after a change in `LOCALAPPDATA` case, odd byte offsets, truncated links, login text in a description and replacements with a different job file or ID.                                                                          | #1716                                                                       |
| A Custom Logs stop cannot report success while the same job is starting.                                                                                               | `packages/sf-plugin/test/customLogService.test.ts` and `packages/sf-plugin/test/customLogWindows.test.ts` race commands for the same job.                                                                                                                                                                | #1695                                                                       |
| When a Windows capture worker exits during a request, only status can check again. Stop must not turn a lost reply into success.                                       | `packages/sf-plugin/test/customLogWindows.test.ts` closes the worker endpoint with a request pending, then ends a connection without a reply, and checks both commands each time.                                                                                                                        | #1695                                                                       |
| The Windows capture worker must start on every Node version the CLI plugin supports.                                                                                   | The dedicated entry point runs directly. The Windows suite runs under the pinned Node version. Check older supported versions separately.                                                                                                                                                                | #1695                                                                       |
| Windows Startup discovery works without PowerShell. A literal `%` can follow an expanded folder name.                                                                  | `packages/sf-plugin/test/customLogWindows.test.ts` checks a redirected folder named `Team 100%` and an unresolved variable.                                                                                                                                                                              | Windows shell review                                                        |
| The Windows Custom Logs service touches the registry only through the API (`windowsRegistry.ts`) and starts no program other than Node.                                | `packages/sf-plugin/test/customLogWindows.test.ts` fails when a service command or worker starts anything except Node, and its hosted Windows test writes, reads and deletes values through `native-reg` in a disposable key.                                                                            | #1695, #1698, #1716, #1746                                                  |
| Text a user reads goes through `localize` (host), `Messages` (webview) or a `%key%` (manifest), with pt-BR text.                                                       | ESLint `no-restricted-syntax` in `eslint.config.mjs` for webview `.tsx` literals and host notification, progress and quick-pick literals; `scripts/l10n-bundles.test.js` for missing pt-BR and literal `contributes` text. Not covered: `t.x ?? 'English'` fallbacks and strings in webview `.ts` files. | #1285, #1300, #1302                                                         |
| Every file Prettier formats matches Prettier's output.                                                                                                                 | `scripts/format.mjs --check` (`pnpm run format:check`) in `pnpm run compile`: fails on a file Git tracks or would add that differs. A generated or copied file goes in `.prettierignore`.                                                                                                                | #1603                                                                       |
| On/off environment variables are read with `envFlag` from `scripts/env-flag.js`.                                                                                       | ESLint rejects a regex tested against `env`. A truthiness check such as `if (env.CI)` is not caught.                                                                                                                                                                                                     | #521, #657                                                                  |
| A child process that a signal ends is a failure.                                                                                                                       | ESLint rejects `code ?? 0` and `status ?? 0`.                                                                                                                                                                                                                                                            | #521, #727                                                                  |
| A Windows program starts through cross-spawn (`execFileImpl` in the extension host), never a hand-built `cmd.exe /c` line.                                             | ESLint rejects reading `ComSpec`, a `cmd` or `cmd.exe` literal (or one starting `cmd /`) and a `/c` or `/k` array element, except inside an assertion. Not caught: `shell: true`, `exec`, or a command line built in a template literal.                                                                 | #632, #724, #732, #838, #1492                                               |
| A webview hook runs on every render, and its dependency list names every value it reads.                                                                               | ESLint `react-hooks/rules-of-hooks` and `react-hooks/exhaustive-deps` for `packages/webview/src`. Not covered: an effect that lists what it reads but re-runs on a change it should ignore (#1605, #1607).                                                                                               | #125, #211, #230, #297, #534, #615, #733, #1338, #1584                      |
| Tests wait for the state they assert, not a fixed sleep or an elapsed-time bound.                                                                                      | `scripts/check-test-timing.mjs` in `pnpm run lint`: ratchet over `scripts/test-timing-baseline.json`.                                                                                                                                                                                                    | #1286, #1297, #1577                                                         |
| Every test file runs in CI, except the files `scripts/test-suites-baseline.json` lists with a reason. That list only shrinks.                                          | `scripts/check-test-suites.mjs` in `pnpm run lint` asks each suite's runner for its files and fails on a tracked `*.test.*` or `*.spec.*` file that no suite CI runs finds, and on a baseline entry the base commit lacks. A new entry needs an administrator's bypass.                                  | #1359, #1644                                                                |
| The Salesforce CLI pin is the same in every setup.                                                                                                                     | `scripts/repo-security.test.js`; `scripts/check-salesforce-cli-smoke-evidence.js` for pin changes.                                                                                                                                                                                                       | #1433, #1486, #1522                                                         |
| Only the `sf` CLI reads and writes Salesforce auth.                                                                                                                    | ESLint `no-restricted-imports` of `@salesforce/core` in core and the extension.                                                                                                                                                                                                                          |                                                                             |
| `plugins/electivus-debug/` is generated from `skills/`.                                                                                                                | `pnpm run check:agent-plugin` in CI.                                                                                                                                                                                                                                                                     |                                                                             |
| No `*.log` or `*.txt` files are committed.                                                                                                                             | `.github/workflows/forbid-sensitive-files.yml`.                                                                                                                                                                                                                                                          |                                                                             |
| A real-time budget in a test (`maxDurationMs`, `--max-time`) covers setup on a loaded runner, or the test waits for the state instead.                                 | Nothing; reviewers check.                                                                                                                                                                                                                                                                                | #1503, #1506                                                                |
| Every editor webview type closes the tabs a previous extension host left.                                                                                              | `createEditorWebviewPanel` in `apps/vscode-extension/src/host/utils/editorTabs.ts` opens only a type its table names, and each entry names the cleanup that closes its tabs. `pnpm run compile` fails on a type missing from the table, and ESLint rejects any other `createWebviewPanel` call.          | #1330, #1541, #1558                                                         |
| A test added with a fix fails on the fix's parent commit, and passes when only internals change.                                                                       | Nothing; reviewers check. State the parent run in the PR.                                                                                                                                                                                                                                                | #1186, #1182, #681, #643                                                    |
| Docs, CHANGELOG lines, PR bodies, this file and the verify skill's feature map say what the code does now, and no more.                                                | `scripts/doc-references.test.js` fails on a `pnpm run` script or repository path that a Markdown file names and that does not exist, except in `CHANGELOG.md` and documents marked `Status: retired`. Claims in prose: nothing; reviewers check.                                                         | #1230, #1312, #1359, #1475, #1559, #1593, #1605, #1606, #1635, #1638, #1646 |

## Project Structure

- `apps/vscode-extension/` contains the VS Code extension host, extension-only adapters under `src/host`, tests, packaging scripts, and bundled media.
- `packages/core/` contains the private Salesforce and local-log business core shared by both product surfaces.
- `packages/protocol/` contains the private, VS Code-free extension/webview message contract.
- `packages/webview/` contains the webview React UI.
- `packages/sf-plugin/` contains class-per-command Salesforce CLI adapters.
- `test/e2e/` contains Playwright scratch-org E2E specs, fixtures, and utilities.
- `test/conformance/` contains the versioned JSON scenarios that check the public API of `@alv/core`.
- `config/` holds scratch-org configuration.
- `force-app/` holds the Dev Hub Apex and objects of the scratch-org pool.
- `infra/` holds the Azure definitions of the telemetry monitor and the Windows lab.
- `docs/` holds architecture/testing/publishing notes and plan docs.
- `scripts/` contains build/test helper scripts.
- `skills/` contains the neutral, portable Agent Skills catalog: `apex-log-viewer-cli`, `apex-debug-investigate`, and `apex-debug-performance`. Install through the standard `skills` CLI, the offline Salesforce plugin installer, or the complete `electivus-debug` agent plugin.
- `plugins/electivus-debug/` and the root marketplace catalogs are generated from `skills/` and `config/agent-plugin.json`. Run `pnpm run build:agent-plugin` after source edits and commit the outputs; do not hand-edit the bundle. `pnpm run check:agent-plugin` verifies freshness.
- `.agents/skills/` contains the repo-only agent skills for working on this repository: `verify-apex-log-viewer` (drive the product against a real org), `verify-capture-lease` (TLA+ model check of the Custom Logs capture lease, replayed on the real code), `verify-sync-checkpoint` (check of the incremental sync checkpoint after overlapping downloads) and `statechart` (checks a TLA+ model or a Lean 4 proof and draws it as Mermaid; `verify-capture-lease` reads its TLC results with it). `statechart` is a copy of another repository's skill, and `.agents/skills/statechart/SOURCE.md` names the commit and the differences. Hermes, Codex and other agents read `.agents/skills/`. Claude Code reads only `.claude/skills/`, so each skill has a relative symlink there (`ln -s ../../.agents/skills/<name> .claude/skills/<link>`); the link name may differ from the skill name, as `.claude/skills/verify` points at `verify-apex-log-viewer`. Hermes loads them once the checkout is trusted with `hermes skills trust`. Each skill sets `metadata.internal: true`, which keeps it out of the public `skills/` catalog. `scripts/repo-agent-skills.test.js` enforces the link targets and the `metadata.internal` flag.

## Shared Runtime Strategy

- Treat the VS Code extension and Salesforce CLI plugin as separate adapters over private `@alv/core`.
- Implement shared behavior in `packages/core` without VS Code or oclif dependencies, then expose it through a class-per-command `sf electivus ...` adapter and the extension's in-process core client.
- The extension bundles `@alv/core` into `dist/extension.js`; never add an embedded plugin runner or a child-process command bridge.
- Keep webview messages and UI-safe DTOs in `packages/protocol`; do not import VS Code there.
- For Logs and Tail, use the single rebindable Webview Session in `apps/vscode-extension/src/provider/webviewSession.ts` for host binding, delayed mount/readiness, visibility, classified delivery, latest-snapshot replay, retries, generation safety, detach/disposal, and mechanical diagnostics; do not recreate those mechanics in providers.
- Keep presentation, authoritative replay snapshots, bootstrap/refresh policy, validated interactions, workflow errors, and surface diagnostics in the Logs/Tail providers. Let host adapters expose remount/replacement capabilities instead of adding panel/sidebar identity branches to Webview Session.
- For log-local workflows, treat the org-first `apexlogs/orgs/<safe-org>/logs/...` layout as the canonical structure while preserving the existing `<safeUser>_<logId>.log` files for backward compatibility; during the transition both layouts may coexist, but avoid introducing additional Apex log layouts.
- Core owns every layout under `apexlogs/`: the Apex logs and the Custom Logs event store at `apexlogs/orgs/<safe-org>/events/`. Both surfaces read and write them only through core, so they never diverge. The event store is a versioned sibling of `logs/` that no Apex log walker reads, and one `capture.lease` per event object picks the single process that subscribes.
- Treat `apexlogs/.alv/sync-state.json` as the shared incremental-sync contract for both surfaces; preserve backward-readable state fields and avoid breaking extension or CLI consumers when evolving it.
- When a CLI flag overlaps with familiar Salesforce CLI behavior, prefer the `sf`-style spelling such as `--target-org`.
- Keep the portable `skills/` catalog as the only Agent Skill source. Bundle it in the npm plugin for offline installation through `sf electivus skill install`; keep installation mechanics in the CLI adapter, with explicit agent/destination selection and no network or agent-home writes during npm installation.
- Debugging workflows synchronize the available log corpus before local content search, then analyze selected transactions. Platform event capture (`sf electivus custom-log capture`) is live only and never fetches events published before it subscribed, so workflows search the event store first and capture while a scenario is reproduced. Preserve offline investigation and optional MCP fallback. Keep the agent plugin version independent of the Salesforce CLI release, and reference the official pinned analyzer with anonymous Apex execution disabled.

## Build and Development

- Use Node `24` via `.nvmrc` for CI and default development.
- For explicitly configured native Arch Linux / WSL2 E2E, use the Node 24 runtime selected in the shell (fnm, another manager or system installation), at or above the `.nvmrc` release; follow `docs/E2E_ARCH_WSL.md` when preparing or running that environment. Keep the CI runtime pinned to the exact `.nvmrc` release.
- Install deps with `pnpm install --frozen-lockfile`.
- Use the pnpm version that `packageManager` in `package.json` pins. pnpm 10 downloads that version by itself, but another pnpm 11 or 12 release stops with "This project is configured to use". To make those releases download the pinned version, set `pnpm_config_pm_on_fail=download` in the environment; the `--pm-on-fail` flag does not reach nested `pnpm run` calls.
- `pnpm run` fails with `ERR_PNPM_VERIFY_DEPS_BEFORE_RUN` until the install has run in that checkout, so install first in a new clone or worktree.
- Clean generated outputs with `pnpm run clean`.
- Type-check only with `pnpm run check-types`. `scripts/check-types.mjs` holds the one list of projects it checks, and it fails when a tracked `.ts` or `.tsx` file is in none of them.
- Lint with `pnpm run lint`. `scripts/lint.mjs` lints every tracked JavaScript and TypeScript file except those `eslint.config.mjs` ignores (the generated `plugins/`, the copied `.agents/skills/statechart/` and a lint fixture), with the types of the projects `scripts/check-types.mjs` lists. Every typescript-eslint rule applies to every TypeScript file. It first runs `scripts/check-test-timing.mjs`, which fails when a test file gains a fixed sleep or an elapsed-time assertion over `scripts/test-timing-baseline.json`, and `scripts/check-test-suites.mjs`, which fails when a test file is in no suite that CI runs or when `scripts/test-suites-baseline.json` gains an entry that the base commit lacks. The base commit is `ALV_BASELINE_BASE`, else the merge base with `origin/main`; CI passes the base branch under a pull request's merge commit.
- Format with `pnpm run format`. `scripts/format.mjs` runs Prettier over the files Git tracks or would add, and `pnpm run format:check` fails on one that differs from Prettier's output.
- Lint, the format check and the same TypeScript validation with `pnpm run compile`.
- Build with `pnpm run build`.
- Build the Salesforce CLI plugin with `pnpm run build:sf-plugin`.
- Build the shared packages with `pnpm run build:shared`.
- Build only the extension host bundle with `pnpm run build:extension`.
- Build only the webview bundle and CSS with `pnpm run build:webview`.
- Prepare a publishable package with `pnpm run package`.
- Watch mode: `pnpm run watch`.
- Extension-only watch: `pnpm run watch:extension`.
- Webview-only watch: `pnpm run watch:webview`.
- Compile extension tests with `pnpm run compile-tests`.
- Watch extension tests with `pnpm run watch-tests`.
- Default local test command: `pnpm test`.
- Node-only extension suite: `pnpm run test:extension:node`.
- Shared package and plugin suites: `pnpm run test:core`, `pnpm run test:protocol`, and `pnpm run test:sf-plugin`.
- Core public-contract scenarios: `pnpm run test:conformance` (also included in `test:core`).
- Shifted-clock event suites: `pnpm run test:shifted-clock` (also included in `test:scripts`).
- E2E utility Jest suite: `pnpm run test:e2e:utils`.
- Script/security regression suite: `pnpm run test:scripts`.
- Unit-focused local test suite: `pnpm run test:unit`.
- Integration suite: `pnpm run test:integration`.
- Combined local test sweep: `pnpm run test:all`.
- Combined CI unit + integration test suites: `pnpm run test:ci`.
- Webview-only Jest suite: `pnpm run test:webview`.
- Playwright scratch-org E2E: `pnpm run test:e2e`.
- Standalone CLI Playwright E2E: `pnpm run test:e2e:cli`.
- Telemetry-validated Playwright E2E: `pnpm run test:e2e:telemetry`.
- Extension host congestion lab (real org, opt-in, not in CI): `pnpm run test:lab:host-congestion`; see `docs/TESTING.md#extension-host-congestion-lab`.
- Docs screenshot capture: `pnpm run docs:screenshots`.
- VSIX smoke test: `pnpm run test:smoke:vsix`.
- Test cache cleanup: `pnpm run test:clean` or `pnpm run test:clean:all`.
- Webview Jest watch mode: `pnpm run test:webview:watch`.
- Tail scrolling in a real browser: `pnpm run test:webview:browser`, with installed Chrome or the Chromium that `CHROME_PATH` names. No other test command includes it; CI runs it in its own job.
- One test file: `pnpm run test:webview packages/webview/src/__tests__/logsColumns.test.ts`, `node --test scripts/doc-references.test.js`, or `pnpm --filter @alv/core exec node --import tsx --test test/soql.test.ts`. The last form also works for `@alv/protocol` and `@electivus/plugin-electivus`; the plugin needs `pnpm run build:core` first. For the Node-only extension suite, set `NODE_TEST_GREP` to a test name pattern.
- After you change a `localize` call or `ptBrByLegacyKey` in `scripts/gen-l10n.cjs`, run `pnpm run l10n:write` and commit `apps/vscode-extension/l10n/`. Do not hand-edit those bundles.
- Regenerate extension icon and banner assets with `pnpm run build:icon` and `pnpm run build:assets`.

## Real Org E2E and Operations

- Local E2E and integration runs can use a Dev Hub already authenticated in the Salesforce CLI by setting `SF_DEVHUB_ALIAS`; Playwright E2E keeps and reuses its single scratch by default, while integration runs keep it only with `SF_TEST_KEEP_ORG=1`. See `docs/TESTING.md#run-locally`. CI, the proxy lab and pool administration are JWT-only: use `node scripts/devhub-local.js verify` or `run -- <command>` with durable private operator state described in `docs/DEVHUB_LOCAL.md`. Once any JWT input is set, never fall back to an alias. Authorized administrator bootstrap and PlatformCLI scratch auth remain separate. Only CI creates a pool slot's scratch org, because CI cannot delete one that another identity owns; a local Pool Lease reuses healthy slots. See `docs/SCRATCH_ORG_POOL.md#slot-ownership`.

- To prove a change in the running product, not only in tests, use the project `verify-apex-log-viewer` skill (`.agents/skills/verify-apex-log-viewer/SKILL.md`). `node .agents/skills/verify-apex-log-viewer/scripts/verify.mjs start` leases a real org the same way `test:e2e` does and keeps VS Code open with the extension under development. Steps drive the webviews and the `sf electivus` plugin, and screenshots and side effects are recorded under the gitignored `output/verify/evidence/`. Always end with `verify.mjs stop`, which releases the pool slot.
- Corporate proxy/MITM E2E lab: `pnpm run test:e2e:proxy-lab`; pass a child command after `--` such as `pnpm run test:e2e:proxy-lab -- pnpm run test:e2e:cli`. Real-org proxy-lab runs require complete Dev Hub JWT inputs from `docs/DEVHUB_JWT.md`; host aliases and `SF_DEVHUB_AUTH_URL` are not fallbacks.
- GitHub real-org E2E is pool-only in `.github/workflows/e2e-playwright.yml`: configure repository variable `SF_SCRATCH_POOL_NAME` plus the four `SF_DEVHUB_*` JWT secrets documented in `docs/DEVHUB_JWT.md`; parallel workflow runs are bounded by the pool's atomic slot leases and wait for capacity instead of using a workflow-level concurrency lock.
- Direct macOS real-org E2E installs Salesforce CLI under the Node runtime pinned by `.nvmrc` and exports the wrapper through `ALV_SF_BIN_PATH`; preserve that isolation when changing Salesforce CLI/runtime setup.
- Faster proxy-lab reruns can reuse Docker dependency volumes with `ALV_E2E_PROXY_LAB_SKIP_PNPM_INSTALL=1 pnpm run test:e2e:proxy-lab -- <child-command>` after dependencies are already installed.
- Salesforce CLI nightly proxy-lab validation uses `pnpm run test:e2e:proxy-lab:sf-nightly -- <child-command>`, for example `pnpm run test:e2e:proxy-lab:sf-nightly -- pnpm run test:e2e -- test/e2e/specs/openLogViewer.e2e.spec.ts`.
- The Custom Logs event specs publish to the dedicated scratch org `alv-events`, and each delivery counts against its daily allocation. A local `test:e2e` or `test:e2e:cli` run without a spec path includes them when that org is authenticated. Pass a spec path, and check it with `--list` first. Publish test events only through `scripts/events-org.mjs`. See `docs/TESTING.md#platform-events-org-custom-logs-capture`.
- Reset proxy-lab Docker volumes only intentionally with `docker compose -f docker-compose.e2e-proxy.yml down --volumes`; they hold the installed dependencies, the VS Code download and the lab CA.
- Scratch-org pool admin commands: `pnpm run scratch-pool:bootstrap`, `pnpm run scratch-pool:list`, `pnpm run scratch-pool:reconcile`, `pnpm run scratch-pool:prewarm`, `pnpm run scratch-pool:disable-slot`, and `pnpm run scratch-pool:reset-slot`. Pass script flags after `--` so pnpm forwards them to the script.
- Telemetry usage reports: `pnpm run telemetry:report -- --subscription=<sub-id> --resource-group=<rg> --app=<app-name>`.
- Azure Monitor infrastructure helpers: preview with `pnpm run azure:monitor:what-if`; deploy with `pnpm run azure:monitor:deploy`.
- Real Windows x64 on demand from a Mac: `node scripts/windows-lab.js up`, then `ssh -- <command>`, `status`, `down` or `destroy`. It keeps everything in one dedicated Azure group behind an Azure auto-shutdown; see `docs/WINDOWS_LAB.md`.

## VS Code Test Runtime Policy

- Follow the official VS Code testing guidance literally: CLI-driven extension tests should default to VS Code `stable`.
- Use VS Code `Insiders` for day-to-day extension development/debugging when you need a separate running instance from the CLI test target.
- Keep unit, integration, and Playwright/E2E test defaults aligned with `stable` unless you are intentionally validating another build via `VSCODE_TEST_VERSION` or `--vscode=...`.
- Do not switch the repo-wide default test runtime to `insiders` just to work around an already-open VS Code instance.
- On Windows, do not launch extension-host suites via `bash scripts/run-tests.sh` from PowerShell. `bash.exe` can resolve to WSL, which makes the runner detect Linux and download `vscode-linux-x64`. Use `pnpm run test:*`, `node scripts/run-tests-cli.js ...`, or `node scripts/run-tests.js ...` directly instead.
- Test generic Webview Session mechanics through its public interface in `apps/vscode-extension/src/node-test/webviewSession.test.ts`; keep provider tests focused on surface-owned snapshots, presentation/workflow policy, validated interactions, errors, and recovery outcomes rather than duplicating session timer, retry, generation, or disposal cases.

## Commit and Pull Request Guidelines

- Use Conventional Commits (for example `feat(logs): add filter`, `fix(tail): handle missing CLI`).
- PRs should include build/test results.
- Update `CHANGELOG.md` for user-facing changes.
- Add screenshots/GIFs for UI changes.
- `Codex review` is an advisory commit status that can stay pending. When you watch a PR, wait only for the required checks. See `docs/CI.md#advisory-codex-review-status`.

## Releases (stable vs pre-release)

This repo follows the VS Code Marketplace pre-release convention:

- **Even minor versions** (for example `0.26.x`) are **stable** releases.
- **Odd minor versions** (for example `0.25.x`) are **pre-releases**.

### Stable release checklist (even minor only)

1. **Collect changes since the last stable release** (previous even minor).
   - Release notes in `CHANGELOG.md` should cover _everything_ since the last stable tag, even if some changes shipped earlier as odd-minor pre-releases.
2. **Update `CHANGELOG.md`**
   - Move items from `Unreleased` into a new version section `## [X.Y.Z]`.
3. **Bump versions**
   - Update `apps/vscode-extension/package.json#version`; dependency resolution remains locked by `pnpm-lock.yaml`.
   - The release workflow validates `git tag vX.Y.Z` matches `apps/vscode-extension/package.json#version`.
4. **Open a release PR**
   - Conventional commit message usually `chore(release): prepare X.Y.Z`.
   - Include verification (recommended): `pnpm run build` + `pnpm run test:ci`.
5. **After merge, create + push the tag**
   - `git checkout main && git pull --ff-only`
   - `git tag -a vX.Y.Z -m "vX.Y.Z" && git push origin vX.Y.Z`
6. **Monitor CI**
   - Tag push triggers `.github/workflows/release.yml` (packages VSIX + creates GitHub Release; Marketplace uses Entra ID/GitHub OIDC, Open VSX uses its PAT, and both retain the `marketplace` environment approval).
   - Useful: `gh run list --workflow release.yml --limit 5`
7. **Local packaging/publishing helpers**
   - Package stable/pre-release VSIX with `pnpm run vsce:package` / `pnpm run vsce:package:pre`.
   - Publish stable/pre-release locally with `pnpm run vsce:publish` / `pnpm run vsce:publish:pre`.
   - Publish to Open VSX locally with `pnpm dlx ovsx publish --pat <token>` or add `--pre-release` for the odd-minor channel.

Salesforce CLI plugin releases are independent: update `packages/sf-plugin/package.json`, merge the release PR, then tag `sf-plugin-vX.Y.Z`. `.github/workflows/sf-plugin-release.yml` validates the tag against the manifest, runs `pnpm run test:sf-plugin`, `pnpm run test:sf-plugin:package`, `pnpm run build:sf-plugin`, and `pnpm run stage:sf-plugin-npm`, publishes the staged package to npm through Trusted Publishing/OIDC, and creates the GitHub release.

Pre-releases are managed by `.github/workflows/prerelease.yml`, which runs only on manual dispatch and packages and publishes the odd-minor pre-release channel. Marketplace uses a dedicated federated managed identity; see `docs/MARKETPLACE_OIDC.md`. The manual `verify_marketplace_only` mode checks authentication and publisher access without publishing.

See also: `docs/PUBLISHING.md` and `docs/CI.md`.

## Security and Configuration Tips

- Salesforce CLI (`sf`) is required for runtime usage.
- Never commit tokens or org-sensitive data.
- Run dependency/provenance checks with `pnpm run security:dependency-sources` and `pnpm run security:pnpm-signatures`.
- Keep logs under `apexlogs/`.
- `*.log` and `*.txt` are forbidden in commits and rejected by `.github/workflows/forbid-sensitive-files.yml`.

## Agent skills

### Issue tracker

Issues and specs live in this repo's GitHub Issues, through the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

The triage roles map to this repo's existing labels, such as `status: triage` and `type: bug`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` at the root and one `adr` folder under `docs/`. See `docs/agents/domain.md`.
