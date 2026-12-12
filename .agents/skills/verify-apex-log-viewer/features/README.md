# Apex Log Viewer verification map

This directory is the maintained source for verifying the user-facing behavior of the Electivus Apex Log Viewer: the VS Code extension and the `sf electivus` CLI plugin. Read this index first, then use the matching feature file as the recipe. `../SKILL.md` covers the session itself (start, doctor, steps, evidence, stop).

## Baseline preconditions

The [platform event steps](./custom-logs.md#platform-event-sources) require a separate session with `--target-org alv-events`. That session has no pool lease or seeded log. For the seeded scratch, check the following before driving the product.

- A session started with `node .agents/skills/verify-apex-log-viewer/scripts/verify.mjs start` printed `"ready": true`.
- `node .agents/skills/verify-apex-log-viewer/scripts/verify.mjs doctor` exits 0. Exit 2 means no session is running.
- The org is a harness scratch: `org.strategy` is `pool` for a pool slot (`SF_SCRATCH_POOL_NAME` or `SF_SCRATCH_STRATEGY=pool`), otherwise `single`, the reused `ALV_E2E_Scratch`. Start seeded it with an `ALV_E2E` debug level, a 60-minute `DEVELOPER_LOG` trace flag at that level on the authenticated user, and one Apex log (`session.seeded.marker`, `session.seeded.logId`).
- VS Code shows the temporary workspace `alv-e2e-ws-*`, whose `.sf/config.json` sets `target-org` to the session org. The profile sets `window.dialogStyle` to `custom`, so modal confirmations render in the workbench, and `workbench.quickOpen.closeOnFocusLost` to `false`, so a webview taking the focus cannot close the palette.
- No step has run yet, so no Electivus webview is open.

## Driving conventions

- Drive through palette titles (`Electivus Apex Logs: …`), webview buttons and the keyboard. Do not use internal commands or webview `postMessage`.
- Locate webviews with `h.logsFrame()`, `h.tailFrame()`, `h.viewerFrame()`, `h.debugFlagsFrame()`, `h.customLogsFrame()` and `h.customLogViewerFrame()`. Inside a frame, prefer `data-testid`, `data-log-id` and ARIA roles over text and position.
- Check the `Org` select before any write. Logs, Tail and each editor copy keep their own org, and the Debug Flags editor opened from Tail starts on Tail's org.
- Use `h.seedLog()` or `h.seedErrorLog()` to make data, and search for the returned `marker`. The org also contains logs from earlier runs.
- Put mutations of org state (trace flags, debug levels, deleted logs, records) back the way they were before the step returns.

## Proof and skip reporting

- UI proof is a screenshot of the action and one of the resulting state. Use `h.shot(name, frame)` for the webview and `node … shot` for the whole window.
- Side-effect proof uses a second channel: files under `session.workspacePath/apexlogs/`, a Tooling read through `h.tooling.*`, or `node … sf -- <cmd> --json`.
- CLI proof is the `cli-*.json` record (command, exit code, stdout, stderr).
- Report each feature ID with the entry point you used, for example "`logs-search` via the panel search box".
- If an entry point cannot be reached, report the attempted step and the unmet precondition. Do not report it as verified through a different path.

## Editor tabs after an extension-host restart

**Developer: Restart Extension Host** closes the previous host's Apex Log Viewer, Debug Flags, Logs editor and Tail editor tabs on activation. With Custom Logs enabled, its list editor and transaction viewers close too. A pinned raw `.log` and Custom Logs long-field text tabs are not part of that cleanup. To verify, open the tabs, pin the raw text preview, take a whole-window shot, restart the host and capture which tabs remain. Run `doctor` again, then reopen a feature through its normal entry point and assert the new webview works. The old host exits with its panels disposed but their tabs still open, and the new host closes them right after it logs `Activating Electivus Apex Log Viewer extension…`. To show which host closed a tab, poll the tab strip every 20 ms and compare the times with the host exit and start in `exthost/exthost.log` and that line in the extension's own log. This is not the same as **Developer: Reload Window**.

## Features

| Feature                   | File                               | Canned steps                                                                                       | Last driven                                                                                                                                         |
| ------------------------- | ---------------------------------- | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Logs panel                | [logs-panel.md](./logs-panel.md)   | `logs-open-viewer`, `frames-shown-control`                                                         | 2026-12-12. Body search, filtered row count, Errors only, cache and the editor copy.                                                                |
| Log Viewer                | [log-viewer.md](./log-viewer.md)   | `logs-open-viewer`                                                                                 | 2026-12-12. Marker highlights, match navigation, Debug Only, raw text, tab reuse and the selected diagnostic row.                                   |
| Tail                      | [tail.md](./tail.md)               | `tail-live`, `tail-flag-cleanup-control`                                                           | 2026-12-12. Live stream, saved log, animated End with Auto-scroll off and restored flags.                                                           |
| Debug Flags               | [debug-flags.md](./debug-flags.md) | `debug-flags-apply-remove`, `debug-flags-preserve-control`, `debug-flags-from-tail-control`        | 2026-12-12. Applied and removed a flag from Logs, checked Tooling, opened from Tail and checked both special targets.                               |
| Custom Logs               | [custom-logs.md](./custom-logs.md) | `custom-logs-setting`, `custom-logs-open-viewer`, `events-capture`, `events-gap`, `events-entries` | 2026-12-12. Account and Contact grids, linked Apex log, JSON event entries and capture gaps on `alv-events`. The pool scratch has no Nebula Logger. |
| `sf electivus` CLI plugin | [sf-cli.md](./sf-cli.md)           | Use `sf --` or `sf --linked --`                                                                    | 2026-12-12. Tooling GET in both modes, shared store, log triage, trace flags, Custom Logs and `capturedElsewhere` with VS Code holding the lease.   |
