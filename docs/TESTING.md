# Testing

For the `devhub-jwt` effort's direct-runner authentication, JWT-only local validation and controlled empty-state credential reimport smoke, see [Direct Dev Hub JWT validation](DEVHUB_JWT.md). Production workflow cutover remains a separate step in #1078.

## Agent Skill distribution

`pnpm run test:sf-plugin` covers offline installer destinations, selection, replacement, rollback, and filesystem errors. `pnpm run test:sf-plugin:package` builds and stages a real npm tarball, extracts it outside the checkout, reuses frozen external runtime dependencies, and executes its command with network/subprocess calls denied. It verifies supporting files and both explicit and legacy CLI flags. The same test also installs the tarball with `npm install --ignore-scripts` from the registry into a temporary project and asserts that the bundled core and `@salesforce/core` resolve one `@jsforce/jsforce-node/lib/request` module, so the proxy dispatcher core sets reaches every request; it never runs the installed code. This package test also runs in `test:scripts` and the plugin release workflow.

`node --test scripts/skills-distribution.test.js` exercises the pinned real `skills` CLI against the neutral repository catalog. It verifies discovery, creates a disposable Git remote, installs into isolated project and home roots for Claude Code, Codex, GitHub Copilot, and Devin, compares deterministic lock hashes, checks optional metadata, enforces portable instructions, and validates active installation and migration guidance. The test accepts the installer's supported copy, symlink, or junction behavior by reading through each agent's public project skill path.

The distribution test is part of `pnpm run test:scripts`. Remote GitHub discovery and the skills.sh catalog page remain post-merge checks because the changed source is unavailable on the default branch before merge and catalog ranking follows remote installation telemetry.

This project uses three test layers:

- Node-only extension tests for modules that can run without a real `vscode` host.
- VS Code integration tests (Mocha running inside the Extension Development Host) for activation, commands, providers, and other `vscode`-bound behavior.
- Playwright E2E tests against a real org across two surfaces: the `sf electivus` plugin and the VS Code extension.

## Core behavioral contract

The versioned corpus under `test/conformance/` validates the public TypeScript core used by VS Code and the Salesforce CLI. Each JSON scenario declares a public operation, exact JSON DTO or classified failure, real temporary-workspace files before and after execution, and unordered process/HTTP interactions. The runner rejects unexpected or unconsumed external calls and normalizes only the temporary root and path separators, so regressions fail without coupling tests to private class structure or incidental call order.

Run `pnpm run test:conformance` to execute the v1 scenarios through `createApexLogViewerCore`. They also run in `test:core`. The command uses Node from the workspace and requires neither Salesforce credentials nor a running IDE UI.

## Commands

- `pnpm run test:webview`: executes the React webview suites under Jest with a jsdom environment (fast, no VS Code host required).
- `pnpm run test:webview:browser` builds the webview and checks scrolling in the built Tail with `packages/webview/src/__tests__/tailListViewport.browser.test.mjs`. The tests use installed Chrome, or a Chromium executable selected with `CHROME_PATH`. They cover native End, a dragged scrollbar thumb, and wheel and touch scrolling up over wrapped rows that are measured for the first time. They sample the rows before each paint and rely on the browser's layout and scroll anchoring, which jsdom does not have. CI runs them in the `Tail Browser Tests` job on Linux and macOS, with the Chromium build that the locked `@playwright/test` version installs. Linux Chromium animates End, so there the End test also covers a scroll that moves the offset before its scroll event.
- `pnpm run test:extension:node`: executes Node-only extension tests under Mocha without launching VS Code.
- `pnpm run test:conformance`: executes the core behavioral contract scenarios through its public facade.
- `pnpm run test:shifted-clock`: runs the Custom Logs event suites with the wall clock moved by +45, +400 and -1 days, so a test that depends on today's date fails now and not next month. `node scripts/test-shifted-clock.mjs --days 31,90` picks other shifts and `--all` runs every core and plugin test file. The runs execute concurrently, because the event suites mostly wait on timers, and report in a fixed order. Each failure prints its assertion message, its location and, for a test file whose process died, its exit code. It also runs in `test:scripts`.
- Slow disk: `scripts/slow-disk.mjs` is a preload that waits `ALV_TEST_SLOW_SYNC_MS` milliseconds before every `FileHandle.sync` and `FileHandle.datasync`, which are all the syncs the Custom Logs event store makes. Use it to reproduce a capture test that fails only on a slow runner: CPU load does not reproduce those failures, a slow sync does. From `packages/core` or `packages/sf-plugin`, run one file with `ALV_TEST_SLOW_SYNC_MS=400 node --import ../../scripts/slow-disk.mjs --import tsx --test test/<file>.test.ts`, and add `--import ../../scripts/shift-clock.mjs` with `ALV_TEST_CLOCK_SHIFT_DAYS` to move the clock in the same run. For the whole shifted sweep on a slow disk, run `ALV_TEST_SLOW_SYNC_MS=150 NODE_OPTIONS="--import $PWD/scripts/slow-disk.mjs" node scripts/test-shifted-clock.mjs`. The preload refuses to run without a delay. No CI job runs it.
- `pnpm run test:unit`: fast path; runs Jest first and then the VS Code-hosted unit scope.
- `pnpm run test:integration`: installs dependency extensions if needed and runs integration tests.
- `pnpm run test:all`: runs the Jest webview suites, the Node-only extension lane, and then both VS Code-hosted scopes.
- `pnpm run test:e2e:cli`: runs the plugin real-org Playwright suite. If build output is missing, it builds the plugin before validating `sf electivus log sync` and `log status` against a seeded scratch org.
- `pnpm run test:e2e`: runs Playwright E2E tests against a real scratch org. The runner uses either the legacy single-scratch flow or the Dev Hub scratch-org pool, depending on the configured strategy. It first runs `pnpm run build:vscode`, which builds the extension host bundle and the webviews but not the Salesforce CLI plugin, because the extension suite never loads the plugin.
- `pnpm run test:e2e:telemetry`: runs the same Playwright E2E suite, but first resolves a dedicated App Insights component for E2E and then validates that telemetry from the current run arrived there.

The Node-only Mocha runner lives in `scripts/run-node-tests.js`. The `sf electivus` real-org runner lives in `scripts/run-playwright-cli-e2e.js` and uses `playwright.cli.config.ts`. The VS Code-hosted test orchestrator lives in `scripts/run-tests.js` and the Mocha programmatic host runner in `apps/vscode-extension/src/test/runner.ts`.

## Test placement guidance

- Put tests in `apps/vscode-extension/src/node-test/` when the module can be loaded without a real `vscode` runtime. Prefer `proxyquire`, fakes, and narrow module seams here.
- Put tests in `apps/vscode-extension/src/test/` when the subject imports `vscode`, depends on activation wiring, touches commands/providers/views, or needs the Extension Development Host lifecycle.
- Keep the default CLI-driven VS Code runtime on `stable`. Use `VSCODE_TEST_VERSION` only when you are intentionally validating another build.
- If a test can be rewritten to avoid `vscode` at runtime, prefer moving it to `src/node-test/` instead of expanding the host-bound suite.

### Webview lifecycle test seams

Webview lifecycle mechanics have one primary public test seam. Provider tests do not inspect session internals or repeat generic timer, visibility, retry-budget, generation, or disposal cases.

| Test area                                               | Owned verification                                                                                                                                                                                                    |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/node-test/webviewSession.test.ts`                  | Public Webview Session behavior in the Node-only lane with a fake host and private fake clock: mount/readiness timing, visibility, delivery, replay, retry, stale work, detach/disposal, and payload-free diagnostics |
| `webviewHost.capabilities.test.ts`                      | Sidebar in-place remount and editor replacement capabilities, without a host-kind discriminator                                                                                                                       |
| `provider.webview.test.ts`                              | Logs presentation, authoritative snapshot composition, bootstrap/refresh decisions, validated interactions, delivery outcomes, workflow errors, and surface recovery                                                  |
| `tailService.test.ts`                                   | Tail snapshot/reset/buffer composition and ordering, bootstrap decisions, validated interactions, workflow errors, and surface recovery                                                                               |
| `logsEditorPanel.test.ts` and `tailEditorPanel.test.ts` | Editor replacement ownership and `retainContextWhenHidden`                                                                                                                                                            |
| `extension.activation.gating.test.ts`                   | Stable activation registration and composed support diagnostics                                                                                                                                                       |

### VS Code UI Test Runner (opcional)

Se você preferir rodar e depurar via UI, instale a extensão “Extension Test Runner”. Use o launch `Extension Tests` (em `.vscode/launch.json`) para abrir o host de testes apontando para `out/test/runner.js`.

## How it works

- VS Code is downloaded via `@vscode/test-electron` and launched with `--extensionDevelopmentPath` and `--extensionTestsPath` (the compiled runner).
- A temporary workspace is created with a minimal `sfdx-project.json` (including `sourceApiVersion`) and opened during tests.
- The CLI real-org suite uses the same scratch-org helper layer as the extension suite, but it stays entirely outside the VS Code host and validates the `sf electivus` workflows directly.
- Playwright E2E runs keep the isolated VS Code profile intentionally minimal. Support extensions are installed per scenario instead of pulling the full Salesforce Extension Pack by default. Replay-specific specs opt into `salesforce.salesforcedx-vscode-apex-replay-debugger`, and the harness dismisses visible VS Code notifications during startup to reduce click interception flakiness.
- Playwright E2E keeps `--extensions-dir` isolated. If a required support extension is missing from that isolated profile, the harness now fails explicitly instead of reusing your machine-wide VS Code extensions.
- On Linux, Playwright E2E launches VS Code with `--use-gl=angle --use-angle=swiftshader`. CI runners and the proxy-lab container have no GPU, so Chromium would otherwise fall back to software compositing. Since VS Code 1.139 (Electron 43), webview renderers on that path intermittently abort (Playwright reports `Target crashed` / `Page crashed`), typically in the second webview opened in the editor area, such as Debug Flags or the Log Viewer. SwiftShader keeps GPU compositing enabled without hardware, which is also closer to Linux desktops.
- On headless Linux, the script re‑executes under `xvfb-run` if available and sets Electron flags to reduce GPU/DBus issues.

## Environment variables

- `VSCODE_TEST_VERSION`: VS Code build to test against. Defaults to `stable` (local e CI); sobrescreva quando precisar validar outra versão.
- `VSCODE_TEST_EXTENSIONS`: Comma-separated list of VS Code extension IDs to install for integration tests (default: `salesforce.salesforcedx-vscode,salesforce.salesforcedx-vscode-apex-replay-debugger`).
- `VSCODE_TEST_FORCE_INSTALL_DEPS=1`: Forces reinstalling dependency extensions even if already present in the cache (useful when debugging flaky installs).
- `VSCODE_TEST_GREP`: Mocha grep filter (string or regexp); use with `VSCODE_TEST_INVERT=1` to invert.
- `VSCODE_TEST_MOCHA_TIMEOUT_MS`: Per‑test timeout (default 120000ms).
- `VSCODE_TEST_TOTAL_TIMEOUT_MS`: Global hard timeout for the whole run.
- `VSCODE_TEST_WORKSPACE`: If set, path opened by the test host. Normally the runner creates one for you.
- `SF_LOG_TRACE=1`: Enables verbose trace logging in the temporary workspace settings.

### Test cache cleanup

- `pnpm run test:clean`: cleans temp test dirs (user data, legacy temp extension dirs) but preserves `.vscode-test/` (VS Code download cache) by default.
- `pnpm run test:clean:all`: fully removes `.vscode-test/` too (forces a re-download on the next run).
- `CLEAN_VSCODE_TEST_CACHE=1`: makes `pnpm run test:clean` remove `.vscode-test/` too (same effect as `test:clean:all`). A test run with it set downloads VS Code into its own temporary profile and leaves `.vscode-test/` to other runs.
- `KEEP_VSCODE_TEST_CACHE=1`: preserves `.vscode-test/` (default behavior; useful to override `CLEAN_*`).
- Test runs in one checkout share `.vscode-test/` and the build outputs. Only one run at a time downloads VS Code into `.vscode-test/`, installs missing dependency extensions there or, in a VSIX smoke run, builds and packages the VSIX. The others print `Waiting for another test run in this checkout to finish writing...` and wait. The lock is the `.vscode-test/alv-runner.lock` directory; when its holder dies without removing it, the next run takes it over after 10 s. An Insiders run downloads VS Code into its own temporary profile, and `--force-install-deps` installs the extensions there, because both replace files in place that another run may be using.
- Ctrl+C during a test run starts no further step. The first Ctrl+C sends SIGINT to the child the runner started for the current step, such as VSIX packaging or the VS Code CLI, and waits for that child to exit. Work that runs inside the runner, such as the VS Code download and its extraction, does not stop, so the first Ctrl+C waits for it to finish. The runner then tries to remove its temporary profile and its workspace. The profile holds the smoke VSIX, the `run-vsce.js` staging copy and, on macOS, the downloaded VS Code archive. A second Ctrl+C sends SIGKILL to that child, or stops waiting for the download, and makes the same attempt. Processes the child started, such as `vsce`, can outlive it and keep writing. An abandoned download that had not yet saved its archive can still save it in the system temp directory before the runner exits. When removing the profile fails because a process still holds a file, for example with `EBUSY` or `EPERM` on Windows, Node makes up to 6 attempts and, on Windows, sleeps 100 ms after the first failed attempt, 200 ms after the second and so on up to 600 ms, about 2.1 s per call. The runner calls the removal at most twice, so a profile that stays held delays the exit by about 4.2 s. If it still fails, the runner prints the path of the directory to remove and leaves it. The workspace removal does not retry. The runner signals no other process.

### Salesforce CLI and scratch org (optional)

Tests do not require an authenticated org by default. If you want the runner to authenticate a Dev Hub and create a scratch org automatically:

- Locally, `SF_DEVHUB_ALIAS`: a Dev Hub you already authenticated in the Salesforce CLI (see [Run locally](#run-locally)).
- Or complete [Dev Hub JWT inputs](DEVHUB_JWT.md): client ID, username, login URL and exactly one inline PEM or key file. CI accepts only JWT; for repeatable local JWT, use [durable JWT inputs](DEVHUB_LOCAL.md).
- `SF_SETUP_SCRATCH=1`: Enables scratch org creation; requires `SF_DEVHUB_ALIAS` or complete JWT locally, and complete JWT in CI.
- `SF_SCRATCH_ALIAS`: Scratch alias (default `ALV_Test_Scratch`).
- `SF_SCRATCH_DURATION`: Scratch duration in days (default `1`).
- `SF_TEST_KEEP_ORG=1`: Skip deleting the scratch org during cleanup.

## Playwright E2E (real org)

The `sf electivus` plugin and VS Code extension suites share the same real-org setup contract:

1. Validating/authenticating the explicitly configured Dev Hub
2. Creating/reusing a scratch org or acquiring one from the scratch-org pool
3. Seeding an Apex log (anonymous Apex with a unique marker)

The CLI suite then validates the plugin surface through `packages/sf-plugin/bin/run.js` or `ALV_ELECTIVUS_PLUGIN_BIN_PATH`:

1. `sf electivus log sync --json` downloads the seeded log into the workspace cache
2. `sf electivus log status --json` reports the synced scratch-org metadata

The VS Code suite launches the extension host and validates the Logs panel + Log Viewer webview UX against the same seeded org, including panel search through local saved log files.

After the workbench loads, the harness waits up to 60 seconds for the extension host to write `Extension host with pid <n> started` to `logs/<session>/window1/exthost/exthost.log` in the launch's user-data-dir. When it does not, VS Code shows "Extension host did not start in 10 seconds" and never activates the extension, so the harness prints the window log's extension host lines, closes VS Code, and launches it once more with a fresh user-data-dir. The run output then shows `[e2e] extension host did not start; relaunching VS Code`. If the second launch has no extension host either, the test fails at once instead of waiting for a webview.

### Run locally

The simplest local setup uses a Dev Hub you already authenticated in the Salesforce CLI. Authenticate it once, then set `SF_DEVHUB_ALIAS` for the run:

```bash
sf org login web --set-default-dev-hub --alias MyDevHub   # once
SF_DEVHUB_ALIAS=MyDevHub pnpm run test:e2e
SF_DEVHUB_ALIAS=MyDevHub pnpm run test:e2e:cli
```

```powershell
$env:SF_DEVHUB_ALIAS = 'MyDevHub'
pnpm run test:e2e
```

To run one spec, pass its path after `--`, for example `pnpm run test:e2e -- test/e2e/specs/openLogViewer.e2e.spec.ts` or `pnpm run test:e2e:cli -- test/e2e/cli/specs/logs.e2e.spec.ts`. pnpm hands the script the `--` itself, and Playwright ignores every path after a `--`, so both runners drop a leading `--` before they start Playwright. Check a filter with `--list` first when a full run would be costly: the suite includes `customLogEventsPanel.e2e.spec.ts`, which publishes platform events to `alv-events` when this machine has it authenticated.

The first run creates a scratch org under `SF_SCRATCH_ALIAS` (default `ALV_E2E_Scratch`); later runs reuse it while it is active. Local runs keep the scratch org by default; set `SF_TEST_KEEP_ORG=0` to delete it after the run. The scratch is created in your normal Salesforce CLI state, so no JWT key or operator configuration is involved, and no pool lease unless you also set `SF_SCRATCH_POOL_NAME`. A local Pool Lease reuses healthy slots and never recreates one; see [Slot ownership](SCRATCH_ORG_POOL.md#slot-ownership). `SF_DEVHUB_ALIAS` also skips the automatic Linux/macOS JWT setup from [DEVHUB_LOCAL.md](DEVHUB_LOCAL.md).

Any JWT input takes precedence over the alias, so a partial JWT configuration fails instead of falling back to it. CI, the proxy lab and the scratch-org pool administrative commands always require JWT.

With JWT inputs or a configured pool instead:

- `SF_TEST_KEEP_ORG=1 pnpm run test:e2e:cli`
- `SF_TEST_KEEP_ORG=1 pnpm run test:e2e`
- `SF_TEST_KEEP_ORG=1 pnpm run test:e2e:telemetry`
- With complete JWT inputs supplied, set `$env:SF_TEST_KEEP_ORG = '1'` then run `pnpm run test:e2e:proxy-lab` in PowerShell.

Useful env vars:

- Complete JWT inputs are mandatory in CI and real-org proxy-lab runs. Legacy Dev Hub authorization URLs are unsupported.
- `SF_DEVHUB_ALIAS`: Local-only Dev Hub alias already authenticated in the Salesforce CLI. Used only when no JWT input is set.
- `SF_SCRATCH_STRATEGY`: `single` or `pool`. If unset, the helper auto-enables pool mode when `SF_SCRATCH_POOL_NAME` is present. Local runs can use either mode; CI forces `pool`.
- `PLAYWRIGHT_WORKERS`: Number of Playwright workers. In pool mode each worker holds one Pool Lease across its consecutive tests, so this controls how many scratch orgs are in use at once; the first failure ends a worker's Pool Lease and retires the environment. Default `1` locally; the GitHub Actions pool workflow also defaults to `1` unless overridden by the `PLAYWRIGHT_WORKERS` repository variable or the `playwright_workers` dispatch input. In single-scratch mode, the Playwright configs force serial execution.
- `PLAYWRIGHT_EXTENSION_PROXY_LAB_WORKERS`: GitHub Actions-only worker override for the Ubuntu VS Code extension proxy-lab lane. This is mapped into `PLAYWRIGHT_WORKERS` for that step.
- `PLAYWRIGHT_SHARD`: Optional local Playwright shard in `current/total` form, for example `1/4`. The GitHub Actions E2E workflow does not set it and runs each OS lane as one full pass.
- `PLAYWRIGHT_SHUFFLE`: Optional shuffled test order, to find tests that depend on state an earlier test left in the leased org. Use `random` for a new seed, or the number an earlier run printed after `shuffle seed` to replay its order. The GitHub Actions E2E workflow sets it from the `playwright_shuffle` dispatch input; pull request runs keep the fixed order.
- `PLAYWRIGHT_RETRIES`: Number of Playwright retries passed by the E2E wrapper.
- `PLAYWRIGHT_TIMEOUT_MS`: Per-test Playwright timeout. Defaults to 15 minutes locally and 6 minutes in the GitHub Actions E2E workflow.
- `PLAYWRIGHT_EXPECT_TIMEOUT_MS`: Playwright expect assertion timeout. Defaults to 60 seconds.
- `SF_SCRATCH_ALIAS`: Scratch alias (default `ALV_E2E_Scratch`).
- `SF_SCRATCH_DURATION`: Scratch duration in days (default `1`).
- `SF_TEST_KEEP_ORG=1`: Keep the scratch org after the run (recommended while iterating).
- `SF_E2E_DEBUG_FLAGS_USERNAME`: Optional username for the Debug Flags E2E user. If unset, tests auto-manage `alv.debugflags.<orgid>@example.com` (create if missing, reuse if present). If the org has no spare Salesforce licenses, tests fall back to the authenticated user.
- `ALV_E2E_TIMING=1`: Prints per-step harness timings for scratch-org setup, VS Code startup, command-palette activation, and webview discovery.
- `ALV_E2E_SHOW_VSCODE=1`: Shows the VS Code window so you can watch a run. By default it stays hidden: on Linux, `pnpm run test:e2e` (and the docs, lab and telemetry runs built on it) re-executes under `xvfb-run` even when a `DISPLAY` exists. On macOS and Windows, which have no virtual display, the harness makes the native window transparent, click-through, unfocusable and absent from the taskbar while Playwright keeps driving it. VS Code may still take focus for a moment when it starts; click any window to get it back. On Linux the flag needs a `DISPLAY`; without one the run still uses Xvfb.
- `HTTP_PROXY` / `HTTPS_PROXY` / `NO_PROXY`: Primary corporate-proxy configuration path, for example `HTTP_PROXY=http://username:pwd@proxy.company.com:8080`. These are honored by the Node-side E2E helpers, scratch-org pool REST calls, Salesforce CLI, VS Code download step, the VS Code extension host with its in-process core, and the standalone plugin. The Salesforce CLI's own commands send a proxied request to the proxy even when `NO_PROXY` names its host; the extension and the plugin honor `NO_PROXY` for their Salesforce REST requests. When a proxy value is not an `http://`, `https://`, `socks://` or `socks5://` URL with a host and no port 0 (an `http://` or `https://` one with a path counts as not usable; a SOCKS URL's path, query and fragment are ignored), the extension and the plugin fail the Salesforce REST requests over its protocol with an error that names the variable, instead of sending them direct. CometD streaming (Tail) follows `https_proxy` and ignores `NO_PROXY`. The Playwright configs enable `NODE_USE_ENV_PROXY=1` automatically when one of these proxy vars is present.
- `ALV_E2E_VSCODE_ENV`: A JSON object applied last to the environment of the VS Code process alone; a `null` value removes the variable. The harness keeps its own environment. To exercise a proxy set only in VS Code settings, remove the proxy variables from VS Code while the harness keeps them, for example `ALV_E2E_VSCODE_ENV='{"HTTP_PROXY":null,"HTTPS_PROXY":null,"http_proxy":null,"https_proxy":null,"NO_PROXY":null,"no_proxy":null,"NODE_USE_ENV_PROXY":null}' pnpm run test:e2e:proxy-lab -- pnpm run test:e2e -- test/e2e/specs/openLogViewer.e2e.spec.ts`. The profile still gets `http.proxy` from the harness proxy.
- `ALV_E2E_PROXY_SERVER`: Optional E2E-only shorthand for ad-hoc local runs when you do not want to export the standard proxy vars globally. Prefer `HTTP_PROXY` / `HTTPS_PROXY` for corporate parity.
- `ALV_E2E_PROXY_BYPASS`: Optional E2E-only shorthand for proxy bypass entries (same semantics as `NO_PROXY`).
- `ALV_E2E_PROXY_PAC_URL`: Adds `--proxy-pac-url=...` to the isolated VS Code launch when your corporate desktop depends on a PAC file.
- `ALV_E2E_PROXY_STRICT_SSL=0`: Writes `http.proxyStrictSSL=false` into the temporary VS Code user profile for legacy MITM proxies that do not have their CA installed yet. Prefer CA-based trust instead when possible.
- `ALV_E2E_USE_SYSTEM_CA=1`: Enables `NODE_USE_SYSTEM_CA=1` for Node-side E2E helpers so scratch-org and telemetry requests can trust the OS certificate store.
- `NODE_EXTRA_CA_CERTS=/path/to/company-ca.pem`: Adds one or more extra PEM certificates for Node-side E2E traffic when the corporate CA is not in the system store.

### Corporate proxy lab

`pnpm run test:e2e:proxy-lab` runs the E2E command inside Docker Compose with a real proxy in front of the runner:

- The orchestrator first runs one `docker compose build`, so BuildKit builds the `proxy` and `runner` images at the same time, before any credential is written to disk. It then starts the runner with `docker compose run`, which no longer rebuilds. The proxy health check polls every second, so the runner starts about a second after mitmproxy is ready.
- `runner` is attached only to an internal Docker network, so direct internet egress is blocked.
- `proxy` is attached to both the internal network and an external egress network, exposing mitmproxy on `http://proxy:8888` only inside Compose.
- The proxy requires Basic authentication using test-only credentials in the proxy URL, matching the corporate shape `http://username:pwd@proxy.company.com:8080`.
- The lab waits for mitmproxy to generate its CA, then proves that authenticated HTTPS through the proxy fails before that CA is trusted.
- The runner installs the mitmproxy CA into the container trust store, exports `NODE_USE_SYSTEM_CA=1`, `ALV_E2E_USE_SYSTEM_CA=1`, `NODE_EXTRA_CA_CERTS`, and `SSL_CERT_FILE`, and keeps VS Code `http.proxyStrictSSL` enabled.
- The lab verifies that `curl` and a dependency-free Node HTTPS check can reach the internet through the authenticated MITM proxy after CA trust is installed. Real-org commands require complete [Dev Hub JWT inputs](DEVHUB_JWT.md); missing/partial configuration fails before Compose starts. Explicit non-real-org smoke commands skip Salesforce authentication.
- Preflight and child use the shared strict JWT policy. A host alias or `SF_DEVHUB_AUTH_URL` cannot bypass it. The child starts with isolated CLI state; Dev Hub JWT and scratch PlatformCLI remain separate.
- Credentials travel in an operation-scoped read-only input mount outside the build context. A unique native Linux volume holds writable CLI state (Windows bind mounts cannot provide its required secret-file permissions). Normal completion removes this volume and the host input; interrupted or blocked cleanup reports the exact recovery resources. Caller-owned key files remain caller-owned.
- The lab sets `SFDX_DISABLE_DNS_CHECK=true` because the runner has no direct DNS/egress path to Salesforce; Salesforce CLI traffic must be validated through the proxy instead.
- `ALV_E2E_PROXY_LAB_PROXY_URL` can override the runner proxy URL for negative tests; by default it is `http://alv-proxy-user:alv-proxy-pass@proxy:8888`.
- Docker named volumes persist dependencies, the pnpm store, `.vscode-test`, npm cache and the lab CA. Salesforce auth caches are no longer mounted or reused. Older auth volumes may still exist and are not deleted automatically; inspect ownership before intentionally resetting any shared volume.
- For an upstream corporate TLS inspector, the host mounts `ALV_E2E_PROXY_LAB_UPSTREAM_CA_FILE` (or the existing `SSL_CERT_FILE`) read-only into the proxy. Its approved roots extend the image's system trust without disabling upstream verification.

`node scripts/run-e2e-proxy-lab.js --help` (or `pnpm run test:e2e:proxy-lab -- --help`) prints the lab's options and the environment variables it reads, without starting Docker. A flag the lab does not know, in the place where the command should start, fails with the same text.

By default the lab runs `pnpm run test:e2e`. To run another E2E command inside the same proxy-only network:

```powershell
pnpm run test:e2e:proxy-lab -- pnpm run test:e2e:cli
```

For local real-org proxy-lab runs, configure the authorized ECA/JWT identity and choose the direct scratch strategy explicitly:

```powershell
$env:SF_DEVHUB_CLIENT_ID = '<authorized ECA consumer key>'
$env:SF_DEVHUB_USERNAME = '<authorized Dev Hub username>'
$env:SF_DEVHUB_LOGIN_URL = 'https://login.salesforce.com'
$env:SF_DEVHUB_PRIVATE_KEY_FILE = 'C:\secure\devhub-private-key.pem'
$env:SF_SCRATCH_STRATEGY = 'single'
$env:SF_TEST_KEEP_ORG = '0'
pnpm run test:e2e:proxy-lab
```

To target the plugin path that powers `logs/list` without paying the full VS Code UI startup cost, run a focused CLI spec:

```powershell
pnpm run test:e2e:proxy-lab -- pnpm run test:e2e:cli -- test/e2e/cli/specs/logs.e2e.spec.ts
```

For faster iteration after the named Docker volumes already contain dependencies:

```powershell
$env:ALV_E2E_PROXY_LAB_SKIP_PNPM_INSTALL = '1'
pnpm run test:e2e:proxy-lab -- pnpm run test:e2e:cli
```

To validate against a Salesforce CLI package override, such as the nightly build that carries upcoming credential-redaction behavior:

```powershell
pnpm run test:e2e:proxy-lab:sf-nightly -- pnpm run test:e2e -- test/e2e/specs/openLogViewer.e2e.spec.ts
```

The standard GitHub Playwright E2E workflow first classifies the changed paths, preserving a successful required summary while safely skipping costly real-org lanes for documentation-only changes. Risk-triggered runs execute one full pass per operating system. Ubuntu runs CLI and VS Code tests through the MITM proxy lab; Windows and macOS run both suites directly. The jobs reuse dependency, VS Code, and Salesforce CLI caches; Windows and macOS restore a Salesforce CLI cache warmed on `main` and never save it from a pull request. When telemetry validation is configured, the Ubuntu extension run emits telemetry under a shared `testRunId`, and a lightweight Ubuntu job queries Log Analytics after the Ubuntu lane passes, in parallel with the Windows and macOS lanes.

Pool-specific env vars:

- `SF_SCRATCH_POOL_NAME`
- The same complete `SF_DEVHUB_*` JWT inputs above
- `SF_SCRATCH_POOL_OWNER`
- `SF_SCRATCH_POOL_LEASE_TTL_SECONDS`
- `SF_SCRATCH_POOL_WAIT_TIMEOUT_SECONDS`
- `SF_SCRATCH_POOL_HEARTBEAT_SECONDS`
- `SF_SCRATCH_POOL_MIN_REMAINING_MINUTES`
- `SF_SCRATCH_POOL_SEED_VERSION`
- `SF_SCRATCH_POOL_SNAPSHOT_NAME`

For the pool bootstrap flow and the stored `sfdxAuthUrl` reuse model, see `docs/SCRATCH_ORG_POOL.md`.

The E2E helpers never auto-discover or retry alternate Dev Hub aliases: they use only the explicit local `SF_DEVHUB_ALIAS` or the JWT identity. Once any JWT input is set, missing, incomplete or rejected JWT fails immediately without alias, cached-account or authorization-URL fallback, locally and in CI.

For Dev Hub bootstrap, operational scripts, and GitHub Actions / Codex Cloud setup, see `docs/SCRATCH_ORG_POOL.md`.

Troubleshooting:

- If `pnpm run test:e2e:cli` reports a missing plugin command, rerun `pnpm run build:sf-plugin` or let the runner rebuild it for you.
- If no org is available, authenticate with `sf org login web`; the extension core reads Salesforce auth state directly and has no CLI-path setting.

- CLI artifacts (screenshots/traces/videos and attached command/stdout/stderr files on failure) are written under `output/playwright-cli/`.
- VS Code Playwright artifacts (screenshots/traces/videos on failure) are written under `output/playwright/`.

### Platform events org (Custom Logs capture)

The Custom Logs platform event source is verified against a real org that no other suite uses: the scratch org `alv-events`, owned by `scripts/events-org.mjs`. Never point these tests at a harness org: publishing `LogEntryEvent__e` into Nebula persists it into `Log__c`.

```bash
node scripts/events-org.mjs ensure     # once: create or reuse the org, deploy the events, assign the permission set (needs $SF_DEVHUB_ALIAS)
node scripts/events-org.mjs verify     # before every spec: exits 1 if anything subscribes to an ALV test event or the describe drifted
node scripts/events-org.mjs limits     # DailyDeliveredPlatformEvents, the allocation every subscriber shares
node scripts/events-org.mjs publish --count 25 --transaction-id demo [--object ALV_Test_Replay__e]
node scripts/events-org.mjs measure --object ALV_Test_Backlog__e --replay -2 --max-events 10000   # timing of a replay; spends one delivery per event
```

The org holds three high-volume events with the same eleven fields and no trigger, flow or process: `ALV_Test_Log__e` for live scenarios, `ALV_Test_Replay__e` for scenarios that replay `-2`, and `ALV_Test_Backlog__e` for the 10,000-event measurement. A `-2` replay delivers every event the channel still retains (at least 72 hours; Salesforce may purge later, so a replay can reach older events), so a replay-heavy scenario on a shared channel would cost whatever else was published there. Separate events keep each cost at what its own scenario published. `alv-events-restricted` is a user without the permission set. The specs publish through the script only, which refuses every other alias.

Every delivery counts against the org's daily allocation (25,000), shared by every run. The CLI spec reads `/limits` before and after, waits until the counter settles (it lags a delivery by one to three minutes and is not monotonic while it lags: a live run read 23685, 23687, 23685 within 25 s), and fails when the org spent more than its commands reported. In four runs the commands reported 80, 120, 166 and 242 deliveries and `/limits` showed 80, 120, 169 and 245, so a run is off by about three. A capture inside a scenario stays at or under 600 deliveries. Replay scenarios cost what `ALV_Test_Replay__e` retains, which grows by about 30 events per spec run and stays for at least 72 hours. A `-2` replay of it cost about 140 deliveries on 2026-11-05.

| Spec                                                 | Scenarios                                                                                                                                                                                                                                                                                                                                                             |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `test/e2e/cli/specs/customLogEvents.e2e.spec.ts`     | Resume is exact (50 live, 30 while stopped, a drain stores 30); offline `list` and `entry` with an empty Salesforce home; whole-event storage and the documented `rg --no-ignore -g '*.ndjson'` search inside a `git init`ed project; `retentionElapsed` and its fresh-confirmation negative; a rejected cursor; a user without Read; two processes; the client limit |
| `test/e2e/cli/specs/customLogEventsPoll.e2e.spec.ts` | A followed subscription outlives the 110 s long poll and receives the next event (2.3 min, one delivery)                                                                                                                                                                                                                                                              |
| `test/e2e/specs/customLogEventsPanel.e2e.spec.ts`    | The panel on an event source: first use shows the allowance and the budget before anything subscribes, then "Only new events" shows five published events newest first and a strip that reaches Live with its tooltip                                                                                                                                                 |

Windows direct CI runs the panel spec in its own step. It leases an events scratch org through the Dev Hub JWT and prepares and verifies it before Playwright starts. The step fails if preparation fails or the report lacks two passes with zero skips. The JSON report and captures are in `events-panel/` inside the Windows Playwright artifact.

That step uses the dedicated one-slot pool `alv-events-panel-1551`. Bootstrap that pool once with its JWT identity. The Windows job creates or renews the scratch under the lease.

```bash
pnpm run scratch-pool:bootstrap -- --pool-key alv-events-panel-1551 --target-size 1 --slot-alias-prefix ALV_EVENTS_PANEL_1551 --scratch-duration-days 1 --seed-version alv-events-panel-v1
```

The CLI specs and the panel spec outside this Windows step can skip when `sf org display --target-org alv-events` fails. Pass the spec path without `--` so Playwright reads it as a filter.

```bash
pnpm run test:e2e:cli specs/customLogEvents.e2e.spec.ts
pnpm run test:e2e:cli specs/customLogEventsPoll.e2e.spec.ts
node scripts/run-playwright-e2e.js specs/customLogEventsPanel.e2e.spec.ts   # set ALV_E2E_SHOW_VSCODE=1 to watch VS Code
```

The `verify-apex-log-viewer` skill has the same flows as steps for PR evidence: start a session with `--target-org alv-events`, then `run events-capture` and `run events-gap` (screenshots of the first-use strip, the Live strip with its tooltip and a gap line).

What a real org showed that the doubles did not:

- A user without Read on the event never reaches the subscribe: the describe fails first, so `capture` ends `CUSTOM_LOG_SOURCE_UNAVAILABLE` (`objectNotReadable`). The refusal Salesforce sends is `403:denied_by_security_policy:create_denied`, not the documented `403::Restricted channel`; core classifies both as `forbidden`, and the spec proves it through core's transport. A Create-only permission set cannot exist (Create depends on Read), and platform event fields have no field-level security (no `FieldPermissions` rows exist for them), so a field the describe hides cannot be produced on a real org. The `hidden` state is covered by unit tests only.
- The concurrent client limit is refused at the handshake with `403::Handshake denied` and `ext.sfdc.failureReason` `403::Organization concurrent user limit exceeded`. The first client refused was the 21st, on a Developer Edition scratch org.
- A rejected cursor reads `400::The replayId {2626120} you provided was invalid...`, and a cursor 1,000,000 ahead of the bus is always rejected. The recovery `-2` replay re-delivers history the store holds, and the writer now drops it before writing.
- A project whose only ready source is an event source used to show "No custom log source is ready": the Source picker needs two ready sources, and the panel never selected an event source by itself. It does now, and the first-use choice still gates the replay.
- Event key prefixes are `e00`, `e01` and `e02`, not always `e00`.
- The process standing by took over 3.2 s after the holder was killed (one run).
- The daily delivery limit text stays documented and unobserved: seeing it takes the whole day's allocation.

#### Not verified against the real org

- **The budget outcome.** It needs a replay larger than half of the remaining allocation, about 5,700 after the measurement below. `capture --follow --initial retained` over `ALV_Test_Backlog__e` reaches it, at a cost of up to 10,000 deliveries. It was not run: the day's allocation could not also pay for the measurement, the specs and reruns. Run it once the counter has recovered, while the backlog is still retained.
- **The proxy lab.** `pnpm run test:e2e:proxy-lab` gives its container the Dev Hub JWT identity and nothing else (`node scripts/devhub-local.js verify` confirms the JWT on the maintainer's machine). `alv-events` is a scratch org whose authorization exists only in the operator's own Salesforce home, and the Dev Hub's JWT cannot reach it. Passing a session token taken from a host alias is the alias fallback the lab forbids, so the real-org proxy smoke is **blocked** until the lab has a sanctioned way to authorize `alv-events`. The direct baseline exists: `customLogEventsPoll.e2e.spec.ts` holds a `--follow` subscription for 130 s, past the 110 s poll, publishes one event and receives it with no `Reconnecting` state. Faye honors `https_proxy` and ignores `NO_PROXY`, and that path is still unexercised against the real org.

#### First-event latency of a `-2` replay (measured 2026-10-31)

Claim: for a 10,000-event backlog of 5.6 KB events, the first event of a `-2` replay arrives 6.1 to 6.6 s after the subscribe is sent (5.3 to 5.4 s after Salesforce acknowledges it), and Salesforce then delivers the backlog in responses of up to 2,600 events (14.6 MB).

Method: `publish --count 5000 --transaction-id backlog --object ALV_Test_Backlog__e --message-chars 5000 --level mixed`, twice (10,000 events in 4 min 52 s, 5.6 KB each as delivered). Then `measure --object ALV_Test_Backlog__e --replay -2 --max-events 10000 --quiet-ms 30000` and, from where it stopped, `measure --replay 1630896 --max-events 6000 --quiet-ms 120000`. `measure` is a plain Faye client, the one core uses, on a 15-core Mac (load average 3 to 6) at about 09:40 local time. It stamps the subscribe call, the acknowledgement and the first callback of each HTTP response. Faye hands a response over only when it is whole, so the first event is the end of the first response.

| Run                  | Ack    | Responses (events, size, seconds after subscribe)                                                         | Stopped                        |
| -------------------- | ------ | --------------------------------------------------------------------------------------------------------- | ------------------------------ |
| `-2`                 | 1.18 s | 1,600 events 9.0 MB at 6.6 s; 2,600 events 14.6 MB at 13.4 s                                              | 30 s of silence, 4,200 events  |
| after replay 1630896 | 0.80 s | 2,000 events 11.2 MB at 6.1 s; 2,600 events 14.6 MB at 13.2 s; 400 events at 64.7 s; 800 events at 69.0 s | 120 s of silence, 5,800 events |

Both runs received contiguous replay ids with no duplicate (4,200 and 5,800 distinct uuids, 1626697 to 1636696), so together they are the whole backlog, and `/limits` fell from 21,415 to 11,415, exactly 10,000 deliveries. The product over the same backlog (`capture --follow --initial retained`, interrupted at 25 s) started the replay at 4 s, showed `Reconnecting (attempt 1, cause: overflow)` at 16 s and `Catching up from the stored position` at 18 s, and ended with `Delivered 5,000, stored 5,000` (5,000 distinct, contiguous events on disk). The 2,600-event response was larger than the 2,000-event queue bound, so core drained, committed and reopened from the stored cursor: nothing was lost or stored twice. But `/limits` fell from 11,415 to 3,815 for that run, 7,600 deliveries for 5,000 stored events. The 2,600 extra equal one response. Whether an overflow reopen makes Salesforce send a response again, or a response was in flight when Ctrl-C closed the client, is not settled: the allowance left (3,815) cannot pay for the rerun.

What limits it. The responses arrive at 1.7 to 2.2 MB/s whatever their size (9.0 MB in 5.4 s, 14.6 MB in 6.8 s, 11.2 MB in 5.3 s, 14.6 MB in 7.1 s), about 360 events a second. The same machine downloaded 30 MB from another host at 44 MB/s, 20 times faster, and parsing a 14.6 MB response takes milliseconds, so neither the link nor the client is the limiter. The pace belongs to Salesforce's replay. That is an inference from consistent rates and the comparison, not a server-side profile. It also says why the first event does not wait for a bigger backlog: Salesforce caps a response near 15 MB, so the first event arrives about 6 s after the subscribe for any backlog of 5.6 KB events. The 870-event recording (0.7 KB events) took 4.8 s.

What it means for `firstEventWait`. The 15 s timer (a new subscription or a cursor under an hour old) clears a 10,000-event backlog by 2.3 times, and the 120 s drain bound by 18. No change. Two other numbers matter more:

- **Silence between responses.** In the second run the third response came 51.5 s after the second, and in the first run nothing came for 30 s. A drain ends `quiet` after 10 s without events, so a drain over a backlog this size ends with part of it undelivered; the stored position is exact, and the next drain continues. A reopened subscription continued within 7 s in the product run, so the silence belongs to one long poll, not to the backlog.
- **Queue bound.** A response of 2,600 events exceeded the bound of 2,000 events, so every large replay showed one `Reconnecting (overflow)` per response. The queue is now bounded by bytes alone (32 MiB holds the 14.6 MB response), and a test replays a 2,600-event response without a reconnect. Rerun the product over the backlog once the allowance allows (it costs about 5,000 deliveries; `capture --follow --initial retained`, Ctrl-C at 25 s) and compare `/limits` with the `Delivered` line: they should now agree, and if they do not, the extra deliveries belong to the interrupt, not to the overflow.

Limits of the number: two raw replays (a third costs 10,000 deliveries, 40 % of a day), one event size, one network path, one time of day. The latency is stated as 6.1 to 6.6 s on n = 2, not as a distribution.

**Retained replays and the 72 hours.** Salesforce keeps a platform event for at least 72 hours and may purge it later; a `-2` replay of `ALV_Test_Replay__e` on 2026-11-05 delivered events 123 hours old. `ALV_Test_Backlog__e` held its 10,000 events until at least 2026-11-03 12:30 UTC, and its retention beyond that was not measured, because measuring it costs 10,000 deliveries. Do not run a `-2` replay of it, from `measure` or from a capture, unless a cost of 10,000 deliveries (40 % of the day) is acceptable. The other two events are unaffected, which is why the backlog has its own event. Do not point a source at `ALV_Test_Backlog__e` except to use that backlog. The counter is a rolling 24 hours: after this work (specs, the two replays and the product run) 3,815 of 25,000 were left at 12:45 UTC on 2026-10-31, and it recovers as those deliveries age out.

### Extension host congestion lab

`pnpm run test:lab:host-congestion` measures how long Logs actions wait in the shared VS Code extension host before the extension starts handling them. It leases the org through the same fixture as `pnpm run test:e2e`, but a `--config` run skips the private macOS bootstrap script, so set `SF_DEVHUB_ALIAS` or the Dev Hub JWT inputs explicitly. It runs once, without retries, and it is not part of any default suite or CI lane.

The lab launches VS Code with this extension and a second test extension, `test/e2e/lab/noisy-neighbor`, that stands in for other extensions sharing the host. It clicks Refresh several times, types a search, and reads the extension's Output log for lines of the form `<Surface>: <type> waited <N> ms in the extension host queue`. It also pairs each Refresh's queue-wait line, first in first out, with the next `Logs: fetched` line to report the foreground refresh time. VS Code's main process stamps each Output line when it arrives, so both ends of a pair cross the same IPC hops. A JSON report and a copy of the Output log are written under `output/lab/host-congestion/`.

| Variable                 | Default            | Effect                                                                                                                                                               |
| ------------------------ | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ALV_LAB_NEIGHBOR`       | unset (quiet host) | `<busyMs>:<periodMs>:<poolJobs>`, for example `400:500:8`: block the host event loop for `busyMs` every `periodMs` and keep `poolJobs` jobs on the libuv threadpool. |
| `ALV_LAB_REFRESHES`      | `6`                | Refresh clicks.                                                                                                                                                      |
| `ALV_LAB_SEED_LOGS`      | `1`                | Apex logs seeded in the org before the run.                                                                                                                          |
| `ALV_LAB_EMPTY_DAY_DIRS` | `0`                | Empty day directories created in the local log store, to emulate a workspace with long history.                                                                      |
| `ALV_LAB_LABEL`          | derived            | Report file prefix.                                                                                                                                                  |

The script rebuilds the extension and webviews first, so a run never measures a stale build. The report records `neighborRunning`, read from the neighbor's own Output channel, plus the git SHA, a dirty-tree flag and the names of `SF_*`/`SFDX_*` variables in the environment. A run fails after writing its report when the neighbor did not apply the requested load, when a requested refresh did not complete, or when the extension logged no queue waits. To reproduce the Salesforce SDK's API-version cache miss that pt-BR and de-DE users hit on every call, run with `SFDX_IGNORE_API_VERSION_CACHE=true` in the environment; changing the locale alone does not reproduce it, because the cached date only fails to parse when it was written under that locale. Percentiles use the same nearest-rank rule as the `host.responsiveness` telemetry.

### Playwright E2E + dedicated App Insights validation

`pnpm run test:e2e:telemetry` is the full telemetry-validation path. It:

1. Resolves or creates the dedicated E2E Application Insights component configured for the environment
2. Reuses the existing Log Analytics workspace from the production telemetry resource
3. Injects a test-only telemetry connection string plus a per-run `testRunId`
4. Runs the full Playwright suite
5. Queries `AppEvents` in the linked Log Analytics workspace and fails if the current run's telemetry does not arrive

The workflow uses this telemetry path automatically when Azure OIDC secrets and the E2E telemetry target variables are configured. Before the Ubuntu extension pass, it exports a dedicated `testRunId`; after all E2E jobs pass, the final telemetry job validates the emitted events without rerunning Playwright. If that Azure configuration is incomplete, the workflow still runs every Playwright suite but skips the telemetry-validation layer. Windows and macOS continue to run non-telemetry Playwright validation.

Required Azure targets for the telemetry path:

- Subscription: `<subscription-id>`
- Resource group: `<telemetry-resource-group>`
- Production App Insights (workspace source): `<prod-app-insights-name>`
- E2E App Insights target: `<e2e-app-insights-name>`
- Shared Log Analytics workspace: `<log-analytics-workspace-name>`

Optional overrides:

- `ALV_E2E_TELEMETRY_SUBSCRIPTION`
- `ALV_E2E_TELEMETRY_RESOURCE_GROUP`
- `ALV_E2E_TELEMETRY_LOCATION`
- `ALV_E2E_TELEMETRY_APP`
- `ALV_E2E_TELEMETRY_BASE_APP`
- `ALV_E2E_TELEMETRY_WORKSPACE_RESOURCE_ID`
- `ALV_E2E_TELEMETRY_QUERY_ATTEMPTS`
- `ALV_E2E_TELEMETRY_QUERY_DELAY_MS`
- `ALV_E2E_TELEMETRY_LOOKBACK`

When `ALV_E2E_TELEMETRY_SUBSCRIPTION` is not set, the telemetry runner falls back to `AZURE_SUBSCRIPTION_ID`. The resource group and App Insights names must be provided explicitly through env vars, CI variables, or an internal runbook; the public repo does not keep live Azure defaults.

The runner scopes the workspace query to the E2E component resource id and `testRunId`, so production and E2E telemetry can share the same workspace safely.

Internal env vars used by the test runner:

- `ALV_ENABLE_TEST_TELEMETRY=1`
- `ALV_TEST_TELEMETRY_CONNECTION_STRING`
- `ALV_TEST_TELEMETRY_RUN_ID`

## Debugging

Use the `Extension Tests` launch config. It points to `out/test/runner.js`. Set breakpoints in `src/test/**/*.ts` (VS Code loads the compiled JavaScript).

## Notes

- The runner enforces Mocha UI `tdd` (`suite`/`test`) and registers the root hooks from `out/test/mocha.setup.js`, which log each test's start and result; a run in which no test passes or fails (for example a scope or grep that matches nothing) fails.
- We inject an HTTPS request shim in tests to avoid interference from extension host instrumentation.
- The temporary workspace is deleted after the run.
