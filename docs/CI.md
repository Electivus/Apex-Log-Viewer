# Continuous Integration

This repository uses GitHub Actions to build, test, package, and publish the extension.

- Workflow CI (`.github/workflows/ci.yml`): build/test on `push` and `pull_request` across `ubuntu-latest`, `windows-latest`, and `macos-latest`. Manual `workflow_dispatch` allows choosing the test scope (`unit`, `integration`, or `all`). This workflow enforces dependency provenance with `node scripts/check-dependency-sources.mjs` before every `pnpm install --frozen-lockfile`, then runs npm registry signature verification (`pnpm run security:pnpm-signatures`) before compile/test. The VSIX smoke test remains Ubuntu-only after the OS matrix succeeds. The `Tail Browser Tests` job runs on `ubuntu-latest` and `macos-latest` next to the matrix: it installs the Chromium build that the locked `@playwright/test` version names and runs `pnpm run test:webview:browser`. It is not in the `main` ruleset's required checks.
- Workflow Dependency Review (`.github/workflows/dependency-review.yml`): blocks pull requests that introduce new moderate-or-higher dependency risk in runtime or development scopes. It also keeps skip-CI markers out of `main`. A squash merge uses the pull request title and body as the commit message, Dependabot copies changelog lines such as `chore(release): 9.8.3 [skip ci]` into the body, and GitHub starts no `push` workflow for a commit message with such a marker. On Dependabot pull requests, the `strip_skip_markers` job runs `scripts/strip-dependabot-skip-markers.mjs` from the default branch, which removes only the markers from the title and body. The required `dependency-review` job waits for it and fails unless the script reports that it finished, so a failed cleanup blocks the merge. The workflow also runs on `edited`, because Dependabot can rewrite the text without a push. It uses `pull_request`, because GitHub blocks `pull_request_target` by default in public repositories. A pull request that a person opens keeps its text. The job changes only the pull request, so a merge form opened before the cleanup, or auto-merge enabled before it, can still hold the old message.
- Workflow E2E (`.github/workflows/e2e-playwright.yml`): risk-classified real scratch-org Playwright validation on `pull_request` and manual dispatch. Documentation-only and other safe changes skip the costly lanes while the stable required summary still succeeds; product, runtime, workflow, script, or E2E changes run the pool-only matrix. It requires `SF_SCRATCH_POOL_NAME` plus complete Dev Hub JWT inputs, holds one Pool Lease per Playwright worker across its consecutive tests, reusing each slot's stored `sfdxAuthUrl`; the first failure ends the Pool Lease and retires the environment, and defaults to `1` Playwright worker unless `PLAYWRIGHT_WORKERS` is set as a repository variable or `playwright_workers` is set for a manual dispatch. Multiple workflow runs may execute concurrently; the atomic lease service admits work up to the configured slot capacity and makes excess workers wait for a slot. Ubuntu runs one full CLI and extension pass through the MITM proxy lab; Windows and macOS run both suites directly. The direct jobs reuse the VS Code cache that CI warms on `main`, restore (but never save) the Salesforce CLI cache warmed by the workflow below, and build their artifacts in the same job. The Ubuntu extension proxy-lab lane has a dedicated `PLAYWRIGHT_EXTENSION_PROXY_LAB_WORKERS` override. When Azure telemetry configuration is present, the Ubuntu extension run emits telemetry and a lightweight job validates it as soon as the Ubuntu lane finishes, in parallel with the direct lanes. The stable `Real Org E2E required` gate summarizes all lanes and is a required status check in the active `main` ruleset. CLI artifacts upload from `output/playwright-cli/`; extension artifacts upload from `output/playwright/`, with OS suffixes for direct Windows/macOS runs.
- Workflow Warm Salesforce CLI cache (`.github/workflows/salesforce-cli-cache.yml`): saves the pinned Salesforce CLI cache for the Windows and macOS Real Org E2E Lanes in the default-branch scope, because caches saved from a pull request are invisible to other pull requests. It reproduces the lanes' Node runtime selection, cache-key resolver inputs and setup, and skips the install when the key already exists. It runs on pushes to `main` that change `.nvmrc`, `scripts/setup-salesforce-cli.mjs` or the workflow itself, every six days inside GitHub's 7-day cache eviction window, and on manual dispatch. It uses a read-only token and no secrets. When changing the pinned CLI version or the lanes' Salesforce CLI setup, change this workflow in the same pull request; `scripts/salesforce-cli-cache-workflow.test.js` fails until both match.
- Workflow Capture Lease Check (`.github/workflows/capture-lease-check.yml`): runs `node .agents/skills/verify-capture-lease/scripts/check.mjs` on `pull_request` when a change touches `workspaceFs.ts`, `store.ts`, the `verify-capture-lease` skill or the workflow itself. The script model-checks the Custom Logs capture lease with TLC and replays the model on the real code, so drift between the two shows up in the pull request. `capture.ts` is left out of the filter because `leaseChild.mjs` stands in for it, so the check passes even when `capture.ts` is broken and a green run would prove nothing. It is not a required check, because GitHub leaves a path-filtered required check pending on pull requests that the filter skips.
- Workflow Slot Recovery (`.github/workflows/slot-recovery.yml`): replaces retired Scratch Org Pool environments outside any Real Org E2E run, so a Pool Lease almost never waits for scratch-org creation. It runs whenever the E2E workflow completes, whatever its conclusion (a flaky first attempt retires its environment even in a green run), hourly, and on manual dispatch. One concurrency group without cancel-in-progress lets a running recovery finish and collapses newer triggers into a single pending run. `workflow_run` and `schedule` always execute the default-branch version, so a pull request cannot change the recovery logic. On Ubuntu, it installs the repository dependencies and the Salesforce CLI pinned by the Real Org E2E Lanes, passes `node scripts/check-real-org-config.js` with the same four Dev Hub JWT secrets and `SF_SCRATCH_POOL_NAME` variable as the E2E workflow, and runs `scratch-pool-admin.js prewarm` for that pool with a read-only token. Prewarm takes a conditional maintenance lease per slot and skips slots that are leased or provisioning. The workflow never runs `reconcile`: replacing retired environments is prewarm's job. When prewarm cannot create a scratch org, for example at the Dev Hub's daily signup limit, the run fails. When a slot's scratch org delete is denied, prewarm warms the other slots and then fails with an error that names each denied slot. `scripts/slot-recovery-workflow.test.js` guards this contract.
- Workflow Release (`.github/workflows/release.yml`): runs on tag push `v*`. Packages the VSIX and publishes to Marketplace through Microsoft Entra ID/GitHub OIDC and Open VSX (if `OVSX_PAT` is configured), subject to the `marketplace` environment approval. Channel is auto‑detected: odd minor → pre‑release; even minor → stable. In this workflow and the Pre‑release workflow, a rerun of a publish job skips each VSIX that the Marketplace or Open VSX already has for that version and target, and publishes the others. In both workflows, each publish job then waits, for at most 30 minutes, until its registry serves the version for every target (the Open VSX wait is skipped with its publish when `OVSX_PAT` is not set): flagged `validated` in the Marketplace `extensionquery` API, and HTTP 200 from `https://open-vsx.org/api/electivus/apex-log-viewer/<target>/<version>`. Past these 30 minutes the job fails and names the targets that are missing (`scripts/wait-for-registry-version.mjs`). The Marketplace validated past stable releases 6 to 11 minutes after the upload. The GitHub release or pre-release is still created before the publish jobs, so it can exist while a registry rejects the version; a failed run is the signal.
- Workflow Pre‑release (`.github/workflows/prerelease.yml`): runs only on manual dispatch, because its publish jobs wait for the `marketplace` environment approval. Builds and packages a pre‑release VSIX, creates/updates a GitHub pre‑release and attaches the asset, and publishes to the Marketplace (OIDC) and Open VSX (`OVSX_PAT`) pre‑release channels after environment approval. The manual `verify_marketplace_only` input checks identity and publisher access without building or publishing. The GitHub pre-release starts as a draft, which has no tag. The assembly uploads the VSIX files and publishes the draft as its last step, which creates the `vX.Y.Z` tag. The assembly fails instead when that tag already has a draft created for another commit, whose VSIX files would end up in the release, or more than one release. If the assembly fails or is cancelled, the `rollback_prerelease` job deletes every release of that tag, and the tag when it points at the run's commit. A tag exists only if the release was already published. The ruleset "Release tags - Protect updates and deletes" blocks the job from deleting that tag, so the job fails and prints the `git push origin :refs/tags/<tag>` command for a repository admin. A rerun of the job tries the tag again. A failed GitHub lookup fails the job.

Build & Test basics:

- Node from `.nvmrc` and pnpm from the root `packageManager` field on `ubuntu-latest`, `windows-latest`, and `macos-latest`. No workflow caches the pnpm store. Over 52 runs it saved no measurable install time, and its per-lockfile entries pushed the VS Code, CodeQL and Salesforce CLI caches out of the repository quota (#1404).
- `pnpm install --frozen-lockfile` → `pnpm run build` → tests. CI defaults to unit tests on manual runs; Release runs all tests.
- `pnpm run build` builds `@alv/core`, `@alv/protocol`, the direct-core extension bundle, the webview, and the standalone Salesforce CLI plugin.
- `pnpm run test:scripts` includes the repository security regression suite plus `node scripts/check-dependency-sources.mjs`, so local script verification catches dependency source drift without waiting for CI.
- `pnpm run test:core`, `pnpm run test:protocol`, and `pnpm run test:sf-plugin` cover shared and CLI boundaries; `pnpm run test:extension:node` covers the in-process core client without launching VS Code.
- Extension packaging uses `--no-dependencies`; `@alv/core` is bundled into `dist/extension.js`, and CI rejects an embedded `sf-plugin/` payload in the VSIX smoke path.

Concurrency: Most workflows use concurrency groups to avoid duplicate runs per ref. The real-org Playwright workflow intentionally has no workflow-level concurrency group: its Dev Hub service locks the pool record while atomically assigning a free slot, each Playwright worker heartbeats and releases its Pool Lease, and acquire retries wait when all slots are busy. Pool size therefore controls useful parallelism across workflow runs without allowing two workers to share a scratch org.

## Workflow Supply Chain Controls

- Third-party and GitHub-owned Actions are pinned to full commit SHAs rather
  than mutable tags. Pin the commit an annotated tag points at, the `vX.Y.Z^{}`
  line of `git ls-remote --tags`, never the tag object's own SHA. The workflow
  still runs, but Dependabot cannot update a tag-object pin (#1393).
- The repository Actions allowlist must include every pinned third-party action,
  and the actions a composite action pins in its own `action.yml`.
  In particular, keep the current `pnpm/action-setup` SHA synchronized with the
  selected-actions policy or workflows will fail before creating jobs.
- Dependency-source policy allows only registry packages and in-repo workspace
  links, and it validates workspace manifests and `pnpm-lock.yaml` before
  dependency install.
- Native pnpm resolution also blocks exotic transitive sources, strictly delays
  regular dependency updates for 24 hours, and rejects registry trust
  downgrades except for reviewed, exact-version lockfile entries.
  Dependabot security updates bypass the age delay while generating their
  lockfile, but CI independently reapplies the policy. A patch newer than 24
  hours must use a reviewed, exact-version `minimumReleaseAgeExclude`; CI never
  trusts every Dependabot-authored lockfile merely based on its author.
- The official analyzer MCP smoke test starts the pinned package through
  `npx`, which resolves its dependencies from the registry outside pnpm. The
  test sets npm's `before` to now minus `minimumReleaseAge`, so that tree
  waits the same 24 hours.
- If `pnpm audit signatures` fails in CI, treat it as a provenance problem:
  investigate the package metadata or lockfile change instead of removing the
  gate.
- `run:` scripts never expand `${{ }}`. A step passes expression values through
  `env` and the script reads the variable, so input text cannot become shell
  code. `scripts/repo-security.test.js` enforces it.
- Checkouts set `persist-credentials: false`, so later steps and uploaded
  artifacts never hold the job token in git config. `gh` reads `GH_TOKEN`, so
  no job needs the persisted token, and `scripts/repo-security.test.js` fails on
  any checkout that persists it. Pre-release's `assemble_release` runs `git ls-remote`
  against `origin`, which works anonymously because the repository is public.
- Release, Pre-release and SF Plugin Release restore no cache. A tag run can
  restore caches saved on the default branch, so a cache written by a `main`
  run would flow into the published VSIX or npm package. setup-node's
  automatic cache already stays off for a pnpm `packageManager`. Setting
  `package-manager-cache: false` keeps it off if that ever changes, and
  `scripts/repo-security.test.js` fails if a cache step is added.

## Advisory Codex Review Status

Every pull request receives independent verification. Codex review is optional. Do not request it or wait for it before proceeding with that verification or evaluating the required checks.

`.github/workflows/codex-review-gate.yml` publishes a commit status named `Codex review` on a pull request head once Codex comments on it. This status is advisory and is not a required check in the repository's ruleset. A watcher must inspect the required checks rather than wait for every status to finish.

- `pending`: Codex's newest comment covers an older head, or its review is still running. A head Codex has not commented on yet has no status at all. This can remain pending indefinitely and does not block a merge.
- `failure`: Codex reported unresolved findings on this head. Assess each finding on its merits during independent verification.
- `success`: Codex completed a review of this head with no unresolved findings. Codex does not review Dependabot pull requests, so they get no status unless someone runs the workflow by hand, which publishes `success`. Neither result replaces independent verification.

The status comes from the machine-readable state in the Codex summary comment, which only the Codex bot can supply. The workflow runs when Codex creates or edits that comment, and by hand through `workflow_dispatch`. It does not run on a push: its `pull_request_target` trigger was removed after every such run failed at startup (#1631). It does not request a review or poll. An absent or pending optional review does not call for a manual review request, workflow rerun or administrative merge override.

The workflow runs from the default branch, so a fork cannot change its code. A fork's own workflow can still publish a check with the same name, so green checks on a fork pull request never replace reading the diff.

## E2E Scratch Org Strategy

The Playwright workflow in `.github/workflows/e2e-playwright.yml` is pool-only in CI:

- It uses the Dev Hub scratch-org pool.
- Each Playwright worker holds one Pool Lease across its consecutive tests. The first test whose status differs from its expected status, a failed fixture teardown or a failed lease health check ends the Pool Lease and retires the environment, and the next test that requests the org, including a retry in a new worker, takes a new Pool Lease. Tests that never request the org take no Pool Lease.
- It runs one full test pass per operating system and defaults to `1` worker unless `PLAYWRIGHT_WORKERS` or `playwright_workers` raises it.
- It runs the `sf electivus` real-org suite before the VS Code extension suite on every E2E lane.
- Ubuntu runs those suites through the MITM proxy lab; Windows and macOS run them directly on the hosted runner.
- An Ubuntu telemetry job runs after the Ubuntu lane, in parallel with the Windows and macOS lanes, and validates the App Insights events emitted by the Ubuntu extension run when telemetry config is present.
- The final `Real Org E2E required` gate runs with `if: always()`: it requires every risk-triggered lane to succeed, allows telemetry to skip safely for a fork, and explicitly verifies that all expensive lanes skipped when the classifier marks a change safe. Do not rename this job without updating the required status check in the `main` ruleset.
- It fails fast when the pool configuration is incomplete instead of falling back to the legacy single-scratch CI path.
- A lease that lands on a retired slot still recreates its scratch org inline. The Slot Recovery workflow replaces retired slots after every run and hourly, so this rarely happens.

### Pool mode

Required repository secrets:

- `SF_DEVHUB_CLIENT_ID`
- `SF_DEVHUB_USERNAME`
- `SF_DEVHUB_LOGIN_URL`
- `SF_DEVHUB_PRIVATE_KEY`

Required repository variables:

- `SF_SCRATCH_POOL_NAME`

Optional repository variables:

- `SF_SCRATCH_POOL_LEASE_TTL_SECONDS`
- `SF_SCRATCH_POOL_WAIT_TIMEOUT_SECONDS`
- `SF_SCRATCH_POOL_HEARTBEAT_SECONDS`
- `SF_SCRATCH_POOL_MIN_REMAINING_MINUTES`
- `SF_SCRATCH_POOL_SEED_VERSION`
- `SF_SCRATCH_POOL_SNAPSHOT_NAME`
- `PLAYWRIGHT_WORKERS`
- `PLAYWRIGHT_EXTENSION_PROXY_LAB_WORKERS`
- `PLAYWRIGHT_RETRIES`
- `PLAYWRIGHT_TIMEOUT_MS`
- `PLAYWRIGHT_EXPECT_TIMEOUT_MS`
- `VSCODE_TEST_VERSION`

Key behavior in pool mode:

- `SF_SCRATCH_STRATEGY=pool` and `PLAYWRIGHT_WORKERS` are injected automatically.
- The workflow defaults to `PLAYWRIGHT_WORKERS=1` in pool mode; repository variables can override it for pull requests, and manual dispatch can override it with the `playwright_workers` input.
- The Ubuntu extension proxy-lab step defaults to `PLAYWRIGHT_EXTENSION_PROXY_LAB_WORKERS=1` and can be raised independently of the CLI and direct Windows/macOS lanes.
- `PLAYWRIGHT_TIMEOUT_MS` and `PLAYWRIGHT_EXPECT_TIMEOUT_MS` default to `360000` and `60000` in GitHub Actions so stuck tests fail faster than the historical local 15-minute test timeout.
- The Ubuntu CLI real-org step runs `pnpm run test:e2e:cli` through the proxy lab with the same scratch-org env contract as the extension step, then uploads `output/playwright-cli/` as a dedicated artifact.
- The Ubuntu extension step then runs `pnpm run test:e2e` through the proxy lab and uploads `output/playwright/` as a dedicated artifact.
- The final Ubuntu telemetry job waits for both E2E jobs and validates the shared `testRunId` emitted by the Ubuntu extension run without rerunning Playwright.
- The Windows/macOS direct matrix runs one full `pnpm run test:e2e:cli` and `pnpm run test:e2e` pass per OS without proxy-lab, reusing the configured caches and uploading artifacts with OS suffixes such as `playwright-cli-e2e-windows` and `playwright-e2e-macos`.
- Workflow runs are not globally serialized. The pool API atomically assigns distinct slots, and acquire retries wait up to `SF_SCRATCH_POOL_WAIT_TIMEOUT_SECONDS` when the configured capacity is full.
- The Playwright configs enable `fullyParallel` in pool mode because each worker holds its own Pool Lease; legacy single-scratch mode stays serial.
- Manual `workflow_dispatch` runs use the same pool-only path as `pull_request`, so dispatch validation exercises the same parallel lease behavior as CI.

The Dev Hub Automation Identity uses JWT through its preauthorized ECA. Scratch signup uses Salesforce's built-in PlatformCLI, and each slot retains its stored `sfdxAuthUrl` for independent consumers. Every credential gate runs `node scripts/check-real-org-config.js`, which validates the actual complete JWT inputs and pool name before real-org work. Missing, partial or redacted values fail; an alias or legacy authorization URL cannot bypass the gate. Keys are passed only to credential gates and real-org steps, never job-wide install/build environments. See [cutover and recovery](DEVHUB_JWT.md#production-workflow-cutover).

Salesforce CLI is pinned to **2.159.7** in all real-org jobs. The setup helper and proxy images use that same default. Windows/Linux use the project Node 24 runtime; macOS captures the supported Node runtime from `.nvmrc` (24.15.0 at cutover) in its sanitized CLI wrapper before restoring the project runtime. CLI upgrades require new signup/export evidence, not a repository-variable override.

On macOS, the job keeps Salesforce state in a private `0700` home under `RUNNER_TEMP`. Electron uses the recorded original runner home for its native keychain. The native VS Code `--extensionEnvironment` argument gives the Extension Host the private home, which the `sf` children it starts for org discovery and access tokens inherit, so they share the runner's scratch credentials. The CLI wrapper also redirects calls from exactly the recorded desktop home, while preserving explicit JWT and importer homes. Both launch boundaries reject incomplete, noncanonical or out-of-scope CI home paths. No credentials are copied to the desktop home or reusable caches. This separation is scoped to macOS GitHub Actions and leaves local launches unchanged. Remove the paired workflow home exports and launch overrides together to reverse it; retain private authentication isolation. The temporary single-spec macOS diagnostic selection has been removed, so the full suite runs on every candidate.

Manual dispatch accepts optional `jwt_smoke_devhub_org_id`, the independently verified authorized Dev Hub ID. Supplying it enables the existing direct JWT lifecycle smokes on Windows/macOS and inside the Ubuntu proxy lab, plus the isolated pool/independent-consumer smoke in that lab. These create and delete their own test scratches, verify export/reimport from empty state, and leave the ordinary full E2E/telemetry gates enabled. Omit it for normal PR-equivalent pool validation.

The telemetry Azure login and validation run only for pull requests and for dispatches from `main`. The federated credential does not trust a dispatch from another branch, so there both steps skip and the run can end green without telemetry proof. Telemetry for such a candidate is proven by the pull request run and by a dispatch at `main` after the merge.

A pull request that changes a `@salesforce/cli@` pin must link a successful smoke run on its head in the description. The `Salesforce CLI pin smoke evidence` job reads the description live, so after you add the link, re-run the failed jobs. It accepts a manual dispatch of this workflow on the exact head with `jwt_smoke_devhub_org_id`, and a new push needs a new smoke. `Real Org E2E required` fails while the job fails.

Operational note:

- Each scratch org is expected to be cleaned and reseeded by the E2E test that uses it. Pooling reduces daily org creation and unlocks test-level parallelism, but it does not replace test-level cleanup.

See also: `docs/SCRATCH_ORG_POOL.md`.

## Setup Azure OIDC for E2E Telemetry Validation

The telemetry-aware Playwright workflow uses `azure/login@v3` with GitHub OIDC. Configure these repository secrets:

- `AZURE_CLIENT_ID`
- `AZURE_TENANT_ID`
- `AZURE_SUBSCRIPTION_ID`

Configure these repository variables:

- `ALV_E2E_TELEMETRY_RESOURCE_GROUP`
- `ALV_E2E_TELEMETRY_LOCATION`
- `ALV_E2E_TELEMETRY_APP`
- `ALV_E2E_TELEMETRY_BASE_APP`
- `ALV_E2E_TELEMETRY_WORKSPACE_RESOURCE_ID` (optional)

When the three Azure OIDC secrets and the required telemetry target variables are present, the Ubuntu extension job exports a dedicated `testRunId`, runs the full Playwright suite, and emits test telemetry. The final telemetry job authenticates to Azure and validates that the current E2E run reached the shared Log Analytics workspace rows for the configured E2E Application Insights component. If any required setting is missing, the workflow still runs all Playwright suites and only skips the telemetry-validation layer. Only the Ubuntu extension job and the telemetry validation job, the two that run `azure/login`, receive `id-token: write`.

## Releases

The release steps for the extension and the Salesforce CLI plugin are in [PUBLISHING.md](PUBLISHING.md), and the Marketplace identity setup is in [Marketplace authentication](MARKETPLACE_OIDC.md). In the Release and Pre-release workflows, only the Marketplace publishing and verification jobs receive `id-token: write`.
