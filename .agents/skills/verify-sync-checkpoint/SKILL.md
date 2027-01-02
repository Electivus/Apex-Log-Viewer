---
name: verify-sync-checkpoint
description: Use when changing incremental Apex log sync, checkpoint selection, or recovery after a partial download.
metadata:
  internal: true
---

# Check incremental sync after overlapping downloads

The checkpoint must identify the newest log from a fully saved catalog, even if an older sync finishes last. If it passes a missing body, the next `sf electivus log sync` can report success without downloading that log.

## Run the check

Use the Node version in `.nvmrc` and the dependencies from `pnpm install --frozen-lockfile`. Run this command from the repository root:

```sh
node node_modules/typescript/bin/tsc -p packages/core --noCheck && node .agents/skills/verify-sync-checkpoint/check.mjs
```

The first command emits the current core without type checking. The second runs the production lifecycle in fresh temporary workspaces. Only the Salesforce remote is a test double. No org login is needed. Expect `PASS: 64 checkpoint histories`.

## What a pass covers

One synthetic org starts with one saved log. Two lifecycle instances read that checkpoint before either gets its catalog response. Writer A sees one new log. Writer B sees that log and a newer one. After both finish, another instance retries with the full catalog and all bodies available.

The checker runs both orders of writer completion, all four ways adjacent start times can be equal or distinct, both availability choices for A's new body, and all four availability choices for B's two new bodies. A cached body remains readable even if the remote cannot serve it. After each writer, `status` must point to the newest log from the fully saved catalogs so far. After the retry, every ID must resolve locally with its original body, and the checkpoint must point to the newest log.

This is exhaustive for those inputs and response orders, not for arbitrary schedules. It does not interleave individual file writes, contend for the lock, cancel a sync, span remote pages, simulate a crash, or test the Salesforce adapter.

## Read a failure

The checker prints the writer order and the input before the failed assertion. In `ties`, bit 0 ties the seed to A's new log; bit 1 ties A's log to B's newest log. `aFails` makes A's new body unavailable. Bits 0 and 1 of `bFails` make those two bodies unavailable to B, oldest first. A missing ID after the healthy retry means the ordinary incremental sync did not recover it. A wrong checkpoint with all bodies present can instead mean an older writer moved the checkpoint backward.

Check the counterexample against the production catalog order and the list call before treating it as a product finding. Do not change the expected checkpoint just to make the check pass.

## Keep the check in sync

Sync commit: `c964135abc4c5ffaf045673ac3431a58655f1a82`

The check was last confirmed to describe the covered files below at that commit. Tooling reads the `Sync commit:` line to count the commits that touched them, so keep it on its own line in that form.

| Covered files                                           | What the check relies on                                                                                                                                                                                                                                      |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/core/src/runtime.ts`                          | `buildApexLogListSoql` orders rows by `StartTime DESC, Id DESC`; `log.sync` selects incremental mode by default.                                                                                                                                              |
| `packages/core/src/logLifecycle.ts`                     | `createApexLogLifecycle().sync` reads the old checkpoint before `listLogs`, waits for materialization, then selects a checkpoint under `withSyncStateLock`. The checker reads it through `status` and obtains the saved bodies through `availableLocalPaths`. |
| `packages/core/src/localStore/workspaceFs.ts`           | `writeFileAtomic` with `keepExisting` links a log body into place only when no regular file exists, so a saved body keeps its original contents. `writeJsonAtomic` replaces the checkpoint file whole.                                                        |
| `packages/sf-plugin/src/commands/electivus/log/sync.ts` | `LogSync.run` passes `--force-full` to core. The flag defaults to false.                                                                                                                                                                                      |

After a change to one of these paths, confirm the catalog order, where `sync` reads the checkpoint, and which saved state a retry can see. Adapt the input and expected behavior if the contract changed. In a scratch copy, remove `successful &&` from `candidateIsNewer` in `logLifecycle.ts` and rerun the command. It must report a body still missing after the retry. Restore the unmodified source in scratch and rerun before advancing the sync commit. If the code changed without this check, first read every commit that touched a covered file since the sync commit, with `git log -p <sync commit>.. -- <covered files>`. Look also for covered code that moved to another file and for new code that writes the checkpoint.
