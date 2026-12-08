# Scratch Org Pool

This repository supports a Dev Hub-backed scratch-org pool for Playwright E2E runs. The pool keeps a fixed set of reusable scratch orgs, hands out exclusive leases through an Apex REST API, and now reuses each slot by storing the scratch org's `sfdxAuthUrl` in the Dev Hub.

## What ships in this repo

- Dev Hub metadata under `force-app/main/default/objects/ALV_ScratchOrgPool__c` and `force-app/main/default/objects/ALV_ScratchOrgPoolSlot__c`
- Custom fields on `ScratchOrgInfo` so each scratch org can be traced back to a pool slot
- Lease API classes `ALVScratchPoolService.cls` and `ALVScratchPoolRest.cls`
- Permission set `ALV_ScratchOrgPoolService.permissionset-meta.xml` for the Dev Hub integration user
- E2E helper support in `test/e2e/utils/scratchOrg.ts`
- Operational CLI in `scripts/scratch-pool-admin.js`

## Dev Hub bootstrap

Deploy the metadata to the Dev Hub and assign the permission set to the integration user that will call the pool API.

```bash
sf project deploy start --target-org DevHubElectivus --source-dir force-app
sf org assign permset --target-org DevHubElectivus --name ALV_ScratchOrgPoolService
```

Create or update the pool records:

```bash
pnpm run scratch-pool:bootstrap -- --target-org DevHubElectivus --pool-key alv-e2e --target-size 30
```

Notes:

- When invoking these scripts through `pnpm run`, keep the extra `--` before the script arguments so pnpm forwards flags like `--pool-key` to the script.
- Administrative commands authenticate only with the JWT identity; `SF_DEVHUB_ALIAS` applies to local test runs, not to these commands.

Useful bootstrap overrides:

- `--scratch-duration-days 30`
- `--lease-ttl-seconds 5400`
- `--acquire-timeout-seconds 600`
- `--min-remaining-minutes 120`
- `--seed-version alv-e2e-baseline-v1`
- `--definition-hash <hash>`
- `--provisioning-mode snapshot --snapshot-name <snapshot>`

Pool maintenance:

```bash
pnpm run scratch-pool:list -- --target-org DevHubElectivus --pool-key alv-e2e
pnpm run scratch-pool:reconcile -- --target-org DevHubElectivus --pool-key alv-e2e
pnpm run scratch-pool:disable-slot -- --target-org DevHubElectivus --pool-key alv-e2e --slot-key slot-02 --reason "maintenance"
pnpm run scratch-pool:reset-slot -- --target-org DevHubElectivus --pool-key alv-e2e --slot-key slot-02 --reason "force recreate"
```

After this migration, `reconcile` marks any slot without a stored `sfdxAuthUrl` as `needs_recreate`, so the next CI lease recreates it once and stores a fresh reusable auth URL.

`prewarm` is the maintenance command to eagerly create every pending scratch org slot instead of waiting for the first E2E worker to trigger recreation. Use `--limit <n>` when you want to warm the pool gradually; a denied slot does not count toward the limit, because it creates no scratch org. `prewarm` refuses to run outside CI, so run it through [Slot Recovery](#slot-recovery); see [Slot ownership](#slot-ownership).

`prewarm` takes a conditional maintenance lease per slot and skips slots that are leased or provisioning, so it is safe while Real Org E2E runs. It recreates every available slot that a Pool Lease would not hand out as is: a slot that is not `healthy`, has no usable stored auth URL, or whose scratch org expires within `SF_SCRATCH_POOL_MIN_REMAINING_MINUTES` (120 minutes by default), the same window in which a Pool Lease recreates a slot instead of reusing it. `list` shows a healthy slot inside that expiry window as `healthy (expired)`, and `list --json` sets `scratchExpired` on it. When a scratch creation fails, prewarm marks that slot `needs_recreate` and stops. When a scratch org delete is denied, prewarm marks that slot `needs_recreate`, keeps its stored credential and continues with the next slot. If the process is cancelled or times out mid-slot, that slot stays `provisioning` until its 90-minute maintenance lease expires.

`reconcile` refreshes each slot's scratch-org inventory from the Dev Hub and is also safe while Real Org E2E runs. It skips slots that are `leased`, `provisioning` or `repairing`. It writes each slot with a conditional update and skips a slot that changed after it was read. It never moves a `needs_recreate` or `broken` slot back to `healthy`. Skipped slots are listed, each with its reason, in `skippedSlots`. A retired slot returns to service only through recreation: `prewarm` (or the next CI Pool Lease that lands on it) replaces its scratch org, and `reset-slot` forces that recreation for a slot that is not yet retired.

A lease that expires without being released, whether a Pool Lease or a maintenance lease, is reclaimed the next time an acquire scans the pool. This happens when a job is cancelled, times out or loses its runner. The reclaim retires the environment: the slot becomes `available` and `needs_recreate`, or stays `broken`. It also loses its stored auth URL, gets `LastRunResult__c` set to `lease-expired`, and records the expired lease's state and owner in `LastError__c`. Slot Recovery or the next CI Pool Lease then recreates the environment, so a scratch org abandoned mid-change never returns to circulation.

## Slot Recovery

The Slot Recovery workflow (`.github/workflows/slot-recovery.yml`) runs `prewarm` for `SF_SCRATCH_POOL_NAME` outside any Real Org E2E run, so a lease almost never waits for scratch creation. It runs after every completed E2E workflow run, whatever its conclusion, hourly, and on manual dispatch. Overlapping triggers collapse into one run at a time. It never runs `reconcile`.

A run fails when prewarm cannot create a scratch org, for example at the Dev Hub's daily signup limit; the next trigger retries the remaining retired slots. The error, which `LastError__c` also records, names the `sf` command that failed and, when `sf` returns a recognizable JSON error envelope, the `sf` error name and any signup error code (such as `C-9999`), but not the CLI's free text, which can hold usernames, record IDs and URLs.

A run also fails when prewarm cannot delete a slot's scratch org. Prewarm warms the other slots first, and then fails with an `INSUFFICIENT_ACCESS` error that names each denied slot. If a signup failure stops the run after a denied delete, the error shows both. Every later run retries the denied slots and fails until the scratch org is deleted; see [Slot ownership](#slot-ownership).

A successful prewarm logs the healthy and `needs_recreate` slot counts. To confirm the outcome, dispatch the workflow and check the pool:

```bash
gh workflow run slot-recovery.yml --repo Electivus/Apex-Log-Viewer
node scripts/devhub-local.js run -- corepack pnpm run scratch-pool:list -- --pool-key '<configured pool>'
```

## Slot ownership

An identity can delete only the scratch orgs it owns, and the CI identity has no broader grant. CI and Slot Recovery must be able to delete every scratch org that a slot references, so two rules apply:

- **Only CI creates a slot's scratch org.** A Pool Lease outside CI reuses healthy slots and never recreates one. This covers `SF_DEVHUB_ALIAS` and any local JWT identity, because a local JWT user can differ from the CI user. Acquire prefers a healthy slot, so a refusal means that no healthy slot was free. The lease then fails with an explanation, keeps the slot's health and stored credential, and records `recreate-refused` in `LastRunResult__c`. Retry after Slot Recovery restores a healthy slot, or unset `SF_SCRATCH_POOL_NAME` and `SF_SCRATCH_STRATEGY` to use the single scratch.
- **A denied delete skips the slot.** A slot can still hold a scratch org that CI cannot delete, for example after an identity change or a run from an older checkout. The lease keeps that slot leased and takes the next one, because acquire would otherwise assign the same slot again. When the lease holds a usable slot, it releases the denied slot as `broken` with its stored credential. The job fails only when no other slot becomes free before `SF_SCRATCH_POOL_WAIT_TIMEOUT_SECONDS`, and that error names the denied slots.

A skipped slot stays out of use until its owner or an administrator deletes the scratch org. Slot Recovery warms the other slots and then fails with `INSUFFICIENT_ACCESS`, naming each denied slot, so a failed Slot Recovery run is the signal to act. `pnpm run scratch-pool:list` shows the reason in `LastError__c`. After the deletion, the next Slot Recovery run or CI lease recreates the slot.

Run recovery through `gh workflow run slot-recovery.yml`. `scratch-pool:prewarm` refuses to run outside CI, because a local JWT identity owns the scratch orgs it creates. The proxy lab sets `CI=true` in its container, so this check does not stop it. Do not point a local proxy-lab run at a shared pool.

## Authentication model

On the `codex/devhub-jwt` effort branch, administrative commands and consumers use the shared [Dev Hub JWT policy](DEVHUB_JWT.md). Production workflow/credential cutover remains #1078; the current Actions contract below is transitional.

- Dev Hub operations use the ECA client ID, explicit username/login URL, and exactly one private-key input documented in `DEVHUB_JWT.md`. CI requires complete JWT.
- Local E2E consumers (not the administrative commands) may explicitly select an already-authenticated `SF_DEVHUB_ALIAS` only when JWT inputs are absent. A failed selected JWT never falls back.
- Scratch-org reuse uses the slot's stored `sfdxAuthUrl`
- The helper reauthenticates a pooled scratch org with `sf org login sfdx-url`

See [pool maintenance, ownership transition and the isolated validation command](DEVHUB_JWT.md#pool-maintenance-and-independent-consumers) for the current operating procedure and observed cleanup results.

The slot object stores `ScratchAuthUrl__c` as a `LongTextArea`. Treat it as a secret:

- do not expose it in page layouts or admin output
- do not enable field history tracking
- do not log it from Apex, Node, or GitHub Actions
- keep field access restricted to the integration user or admin-only maintenance flows

## Local E2E usage

Set these env vars before running Playwright:

- `SF_SCRATCH_STRATEGY=pool`
- `SF_SCRATCH_POOL_NAME=alv-e2e`
- Complete JWT inputs from `DEVHUB_JWT.md`, or an explicit authenticated local alias with JWT absent

A local Pool Lease reuses healthy slots and never recreates one; see [Slot ownership](#slot-ownership).

Optional tuning:

- `PLAYWRIGHT_WORKERS=7`
- `PLAYWRIGHT_SHARD=1/4`
- `SF_SCRATCH_POOL_OWNER=<owner-label>`
- `SF_SCRATCH_POOL_LEASE_TTL_SECONDS=5400`
- `SF_SCRATCH_POOL_WAIT_TIMEOUT_SECONDS=600`
- `SF_SCRATCH_POOL_HEARTBEAT_SECONDS=60`
- `SF_SCRATCH_POOL_MIN_REMAINING_MINUTES=120`
- `SF_SCRATCH_POOL_SEED_VERSION=alv-e2e-baseline-v1`
- `SF_SCRATCH_POOL_SNAPSHOT_NAME=<snapshot>`

Example:

```powershell
$env:SF_SCRATCH_STRATEGY = 'pool'
$env:SF_SCRATCH_POOL_NAME = 'alv-e2e'
$env:PLAYWRIGHT_WORKERS = '1'
$env:PLAYWRIGHT_SHARD = '1/4'
pnpm run test:e2e
```

If `SF_SCRATCH_STRATEGY` is unset, the helper automatically switches to pool mode when `SF_SCRATCH_POOL_NAME` is present. The legacy single-scratch flow still works and remains the fallback when the pool is not configured.

In pool mode, each Playwright worker holds one Pool Lease across its consecutive tests, from the first test that requests the org until the worker ends or the first failure ends it and marks the slot `needs_recreate`. Consecutive tests in one worker share that environment, so each test must tolerate state left by earlier tests. `PLAYWRIGHT_WORKERS` controls how many workers, each with its own Pool Lease, run at the same time. In legacy single-scratch mode, the Playwright configs force serial execution so parallel tests do not share the same scratch alias.

## GitHub Actions

The Playwright workflow is pool-only in CI. It requires `SF_SCRATCH_POOL_NAME` and all four JWT secrets below, and it fails fast when any input is missing or invalid instead of falling back to the legacy single-scratch path.

Repository secrets for pool mode:

- `SF_DEVHUB_CLIENT_ID`
- `SF_DEVHUB_USERNAME`
- `SF_DEVHUB_LOGIN_URL`
- `SF_DEVHUB_PRIVATE_KEY`

Repository variables for pool mode:

- `SF_SCRATCH_POOL_NAME`
- `SF_SCRATCH_POOL_LEASE_TTL_SECONDS` (optional)
- `SF_SCRATCH_POOL_WAIT_TIMEOUT_SECONDS` (optional)
- `SF_SCRATCH_POOL_HEARTBEAT_SECONDS` (optional)
- `SF_SCRATCH_POOL_MIN_REMAINING_MINUTES` (optional)
- `SF_SCRATCH_POOL_SEED_VERSION` (optional)
- `SF_SCRATCH_POOL_SNAPSHOT_NAME` (optional)
- `PLAYWRIGHT_WORKERS` (optional)
- `PLAYWRIGHT_EXTENSION_PROXY_LAB_WORKERS` (optional; Ubuntu VS Code extension proxy-lab lane)
- `PLAYWRIGHT_RETRIES` (optional)
- `PLAYWRIGHT_TIMEOUT_MS` (optional)
- `PLAYWRIGHT_EXPECT_TIMEOUT_MS` (optional)

When pool mode is active, each Playwright worker holds one Pool Lease across its consecutive tests and reuses the stored `sfdxAuthUrl` for that slot. The repository workflow defaults to `1` Playwright worker; set `PLAYWRIGHT_WORKERS` as an Actions repository variable, or use the `playwright_workers` dispatch input, to run several workers, each with its own Pool Lease, concurrently. The Ubuntu VS Code extension proxy-lab lane can be tuned independently with `PLAYWRIGHT_EXTENSION_PROXY_LAB_WORKERS` because it runs VS Code/Electron inside Docker.

The workflow intentionally has no workflow-level concurrency group. The Apex pool service locks the pool record while it atomically assigns a free slot, so parallel PR and manual runs can use the configured capacity without sharing an org. When every slot is leased, clients retry until `SF_SCRATCH_POOL_WAIT_TIMEOUT_SECONDS` instead of over-leasing the pool.

## Codex Cloud

Codex Cloud consumers use the same shared JWT inputs for Dev Hub access and the same slot-specific `sfdxAuthUrl` for scratch reuse. Supply JWT inputs through the environment's approved secret mechanism; keep the workflow-owned key/state alive through the final lease release. The dedicated identity is provisioned; see [workflow cutover and recovery](DEVHUB_JWT.md#production-workflow-cutover) for production evidence and ownership constraints.
