![Apex Log Viewer banner](https://raw.githubusercontent.com/Electivus/Apex-Log-Viewer/main/apps/vscode-extension/media/banner.png)

# Electivus Apex Log Viewer

Electivus Apex Log Viewer is a Salesforce debug log viewer for VS Code. Salesforce's own **Salesforce Apex Log** extension retrieves logs and manages trace flags. This extension adds what you need once the logs are on your machine:

- Full-text search across the bodies of downloaded logs, with match snippets.
- Error and triage badges that mark failing logs in the list before you open them.
- An **Execution Map** of a log: what called what, across triggers, flows, Integration Procedures, packages and async jobs, and where each limit went.
- **Apex Tail** for live logs and **Custom Logs** for Nebula Logger and other logging-framework records.
- The `sf electivus` Salesforce CLI plugin and agent skills, so Codex, Claude Code, and GitHub Copilot can sync and search the same logs.

[Install from Marketplace](https://marketplace.visualstudio.com/items?itemName=electivus.apex-log-viewer) · [Changelog](CHANGELOG.md) · [Report an issue](https://github.com/Electivus/Apex-Log-Viewer/issues)

![CI](https://github.com/Electivus/Apex-Log-Viewer/actions/workflows/ci.yml/badge.svg?branch=main)
![VS Marketplace Version](https://img.shields.io/visual-studio-marketplace/v/electivus.apex-log-viewer?label=Marketplace)
![Installs](https://img.shields.io/visual-studio-marketplace/i/electivus.apex-log-viewer)
![Downloads](https://img.shields.io/visual-studio-marketplace/d/electivus.apex-log-viewer)
![Rating](https://img.shields.io/visual-studio-marketplace/r/electivus.apex-log-viewer)
![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)
[![skills.sh](https://skills.sh/b/Electivus/Apex-Log-Viewer)](https://skills.sh/Electivus/Apex-Log-Viewer)

## Find the views after you install

The extension adds no Activity Bar icon. Its views live in the bottom panel of VS Code, next to Terminal and Problems. Press `Ctrl+J` (`Cmd+J` on macOS) to show the panel, then pick a tab:

- **Apex Logs** lists, searches, and opens the logs of your org.
- **Apex Tail** streams logs while you run your code.
- **Custom Logs** reads Nebula Logger and other logging-framework records. It is experimental and hidden until you set `electivus.apexLogViewer.customLogs.enabled` to `true`.

To open a tab from the Command Palette (`Ctrl+Shift+P`, or `Cmd+Shift+P` on macOS), run `Electivus Apex Logs: Refresh Logs` for **Apex Logs** or `Electivus Apex Logs: Tail Logs` for **Apex Tail**. In a Salesforce project, the **Apex Logs** item at the bottom left of the status bar opens the same tab.

### Get your first log in 3 steps

1. Open a Salesforce project (a folder that contains `sfdx-project.json`) and authorize an org with `sf org login web`.
2. Run `Electivus Apex Logs: Refresh Logs`. The **Apex Logs** tab opens and lists the logs of your default org, or of the first authorized org if you have no default. Run `Electivus Apex Logs: Select Org` to pick another org.
3. Select a row and press `Enter` to open the log in the Log Viewer. Use the search box to search inside the log bodies the extension has downloaded.

If the list is empty, Salesforce has not written a log yet. It writes one only while a trace flag is active for the user. Select **Debug Flags** in the Apex Logs toolbar, apply a flag, run your code, and refresh.

## What It Does Best

- Search across downloaded Apex log bodies with match snippets, so you can find the right log by business terms, IDs, or exception context instead of guessing by timestamp.
- Highlight logs that deserve attention with error and triage badges directly in the list.
- Open a dedicated **Apex Log Viewer** with parsed entries, focused filters, and a diagnostics sidebar.
- See a transaction as an **Execution Map**, like the service map of an APM: one card per component, with the share of the limit it used on its own.
- Tail live logs, open the selected log, or hand it off to Apex Replay Debugger without leaving VS Code.
- Read the application logs that Nebula Logger or your own logging framework stores in Salesforce records or publishes as platform events, with JSON payload columns and a link to the matching Apex debug log. Captured events stay on disk after Salesforce drops them.
- Manage TraceFlags in a dedicated **Apex Debug Flags** screen with more room than the standard panel view. Flags default to `DEVELOPER_LOG`, the type Apex checkpoints need; choose `USER_DEBUG` from the Log type select when you need it.
- Switch orgs quickly and keep the workflow centered on the org you are actively investigating.

## Screenshots

![Search, snippets, triage, and local log search](https://raw.githubusercontent.com/Electivus/Apex-Log-Viewer/main/apps/vscode-extension/media/docs/hero.png)

Search in the **Apex Logs** panel is optimized for locally saved log bodies, so the most effective flow is:

1. Refresh logs.
2. Search by the phrase, record ID, correlation ID, or exception detail you already know.
3. Scroll for more rows when you want to keep exploring the current result set.
4. Use **Download all logs** when the refreshed and scrolled set still did not surface what you need, or when you want to pull the whole org backlog into the workspace in one shot.
5. Open the best candidate in the dedicated viewer.

![Dedicated Apex Log Viewer with the failure banner and diagnostics](https://raw.githubusercontent.com/Electivus/Apex-Log-Viewer/main/apps/vscode-extension/media/docs/log-viewer.png)

![Execution Map of an order activation that went over the SOQL limit, with the jobs it launched](https://raw.githubusercontent.com/Electivus/Apex-Log-Viewer/main/apps/vscode-extension/media/docs/execution-map.png)

![Apex Debug Flags editor](https://raw.githubusercontent.com/Electivus/Apex-Log-Viewer/main/apps/vscode-extension/media/docs/debug-flags.png)

![Real-time Apex log tail](https://raw.githubusercontent.com/Electivus/Apex-Log-Viewer/main/apps/vscode-extension/media/docs/tail.png)

![Custom Logs with JSON payload columns and a search over the loaded rows](https://raw.githubusercontent.com/Electivus/Apex-Log-Viewer/main/apps/vscode-extension/media/docs/custom-logs.png)

## Requirements

- Salesforce CLI installed and authenticated, with its `sf` command. The deprecated `sfdx-cli` package, which installs only `sfdx`, does not work; the current Salesforce CLI installs both commands.
- VS Code 1.105+.
- Standalone Salesforce CLI plugin: Node.js 22.19+.
- Recommended for Replay Debugger: Salesforce Extension Pack (`salesforce.salesforcedx-vscode`).

Login example:

```bash
sf org login web
```

## Install

- From VS Code: open Extensions (`Ctrl/Cmd+Shift+X`), search for `Electivus Apex Log Viewer`, then install.
- From the Marketplace: use the install link above.
- From the CLI: `code --install-extension electivus.apex-log-viewer`

## Salesforce CLI Plugin

Install the Salesforce CLI plugin to use the same local-first commands exposed through the `sf electivus` namespace:

```bash
sf plugins install @electivus/plugin-electivus
sf electivus log sync --target-org my-org --concurrency 6
sf electivus log status --target-org my-org
```

`log sync` resolves org auth through Salesforce Core, lists `ApexLog` rows, and downloads raw log bodies over the Salesforce Tooling REST API. It materializes those bodies under `apexlogs/`, keeps incremental state in `apexlogs/.alv/sync-state.json`, writes the canonical org-first layout at `apexlogs/orgs/<safe-target-org>/logs/YYYY-MM-DD/<logId>.log`, and removes legacy SQLite search index files. Use `--concurrency` to tune parallel body downloads.

The plugin runs inside `sf` with its own copy of `@salesforce/core`. It reads org auth in-process and, after Salesforce rejects a session, refreshes the token and saves it itself, as any `sf` command does. The VS Code extension instead asks `sf` for tokens and writes no auth file.

`sf electivus custom-log` reads the same application logs as the Custom Logs panel, for example `sf electivus custom-log list --target-org my-org --min-level ERROR --since 24h --json`. A logging framework that only publishes platform events, such as `nebula-events`, needs `sf electivus custom-log capture --source nebula-events --target-org my-org` first. It stores the events under `apexlogs/`, and `list` then reads them offline. On macOS and Windows, use the [Custom Logs service](docs/CUSTOM_LOGS.md#run-capture-at-login) to capture at login without an open terminal. See [Custom Logs commands](docs/CUSTOM_LOGS.md#commands) and [Event sources](docs/CUSTOM_LOGS.md#event-sources).

The VS Code extension and plugin are independent adapters over the private shared `@alv/core`. The extension bundles the core directly and never packages or spawns the plugin, so extension users do not install the plugin. The published plugin provides the same camelCase JSON operations for terminal and agent workflows.
The standalone plugin runs on Node.js 22.19+; extension users get the compatible runtime through VS Code 1.105+.

## Electivus Debug Agent Plugin and Skills

The `electivus-debug` agent plugin combines local log discovery, functional debugging and performance investigation for Codex, Claude Code and GitHub Copilot. Its three portable skills synchronize the available logs with `sf electivus`, search the local corpus for the relevant transaction, then diagnose and verify a correction. The optional Certinia MCP analyzes selected files with anonymous Apex execution disabled.

See the [complete plugin installation guide](docs/AGENT-SKILL.md#complete-agent-plugin) for each client. The generated bundle lives in `plugins/electivus-debug`; canonical skills remain under `skills/` and can also be installed separately.

For corporate environments that permit npm but block GitHub, install the bundled skills locally:

```bash
sf plugins install @electivus/plugin-electivus
sf electivus skill install
# Non-interactive installation into the current project:
sf electivus skill install --all --agent codex --json
```

The installer asks which agents to target, defaults to project scope, and supports Claude Code, Codex, GitHub Copilot, Devin, or `--skills-dir` for another client. It reads only files shipped in the plugin. Use `--all` for all three skills, repeat `--skill <name>` to select skills, `--global` for a user-wide installation, `--dry-run` to preview, and `--force` to replace different content. Without a skill selection it preserves the original `apex-log-viewer-cli` installation and JSON contract.

Alternatively, preview the repository's portable Agent Skills without installing them:

```bash
npx skills add Electivus/Apex-Log-Viewer --list
```

From a Salesforce project, install `apex-log-viewer-cli` for the agents detected by the standard `skills` CLI:

```bash
npx skills add Electivus/Apex-Log-Viewer --skill apex-log-viewer-cli
```

Project scope is the default. Review and commit the generated `skills-lock.json` so the team records the source, selected skill, and content hash. The same Agent Skills-compatible package works with Claude Code, Codex, GitHub Copilot, Devin, and other clients that implement the shared format; the repository smoke test exercises the four named agents with the pinned real installer.

See [Agent Skill installation and migration](docs/AGENT-SKILL.md) for offline installation, updates for each distribution channel, global installation, lockfile restoration, and verify-first migration.

## Usage

The extension activates automatically when the workspace contains `sfdx-project.json`. You can also activate it on demand by opening an Apex log or running one of the commands below.

### Open the Apex Logs Panel

1. Open the VS Code panel area.
2. Switch to **Apex Logs**.
3. Run `Electivus Apex Logs: Refresh Logs` if the panel is not already populated.

### Search Downloaded Logs

- Run **Refresh Logs** to populate the list immediately while the shared runtime syncs bodies in the background.
- Use the search box to search visible metadata plus locally synced log bodies.
- Match snippets appear in the `Match` column when the hit comes from the saved log file.
- Scroll to load more rows from the current list when you want to keep widening the search incrementally.
- Use **Download all logs** when the refreshed and scrolled set still is not enough, or when you want to pull all logs from the selected org into local search in one action.
- Combine search with the **Errors only** switch and the **Filters** menu, which narrows the list by user, operation, and status.

### Review Triage Faster

- Error badges and triage reasons surface logs that deserve attention before you open them.
- The `Errors only` switch is useful when you want to reduce noise to the failing paths.
- Sorting and infinite scroll still apply, so you can keep narrowing the list without leaving the panel.

### Open the Dedicated Viewer

- Press `Enter` on a selected row or open the log from the list.
- The dedicated **Apex Log Viewer** parses the log into debug, SOQL, DML, and error-oriented views.
- When a log failed, a banner names the error, and **Go to error** selects that entry.
- Use the built-in search box to jump between matching entries.
- Use the diagnostics sidebar to land on mapped failures and warnings faster.

### See Where the Limits Went

- Select **Execution Map** in the Log Viewer, above an Apex `.log` file, or in the Command Palette.
- Pick a limit at the top: SOQL, rows read, DML, rows written, CPU, callouts, or time. Every view then shows that limit.
- **Map** shows what called what, by object and automation or by class. **Cascade** shows each step in the order it ran. **Lanes** shows when each component ran.
- A hatched bar is use that the log does not state line by line, such as the queries of a flow or an Integration Procedure. The map infers it from the limit counters in the log.
- **Cycle** lists the queueable, future, and platform event transactions that the log launched, when their logs started within 10 minutes of it. A job that the log does not name, such as a `@future` method, is linked only when it started within about 30 seconds after the transaction that launched it ended. **Get nearby logs from the org** downloads the missing ones.
- The map needs `APEX_CODE` at `FINE` or higher to show classes and methods, and `SYSTEM` at `FINE` or higher to name the jobs.

### Tail Logs

- Run `Electivus Apex Logs: Tail Logs` to open the **Apex Tail** panel.
- Start or stop streaming from the toolbar.
- Search live output, keep auto-scroll on, and open or replay the selected log from the same screen.

### Read Custom Logs

- Custom Logs is experimental and off by default. Set `electivus.apexLogViewer.customLogs.enabled` to `true` to show it; no reload is needed. The `sf electivus custom-log` commands work without the setting.
- Open **Custom Logs** in the VS Code panel area to read the log records that a logging framework stores in Salesforce. For Nebula Logger, the list shows one row per `LogEntry__c`, with fields of its `Log__c` as columns.
- Pick an event source, such as `nebula-events`, to read logs that exist only as platform events. The panel shows events from the local store and marks possible gaps. Choose **Start live capture** to receive new events in VS Code. Opening the panel does not start a subscription.
- Nebula Logger needs no configuration. Map other objects under `plugins.electivus.customLogs` in `sfdx-project.json`. **Configure** opens that block, and the editor validates it.
- Search the loaded rows, their record columns and their JSON paths and values from one box, filter by level, user, and time in Salesforce from **Filters**, and add JSON payload keys as columns.
- Open a row to read the whole transaction, its long fields, and the matching Apex debug log.
- See [docs/CUSTOM_LOGS.md](docs/CUSTOM_LOGS.md) for the mapping format, permissions, and the `sf electivus custom-log` commands.

### Configure Debug Flags

- Open **Debug Flags** from either the **Apex Logs** toolbar or the **Apex Tail** toolbar.
- Search active users by name or username.
- Pick the log type: `DEVELOPER_LOG` by default (Apex checkpoints need it; Salesforce keeps these logs 24 hours) or `USER_DEBUG` (the Setup > Debug Logs type; kept 7 days).
- Review the current status, level, and expiration for that log type.
- See when the other log type's flag matters: an active `DEVELOPER_LOG` flag (for example the Developer Console's) sets the level even when you look at `USER_DEBUG`, and a `DEVELOPER_LOG` view with no flag points you to an active `USER_DEBUG` flag.
- Apply or remove trace flags with a custom TTL.
- Use the **Debug Level Manager** to create or tune a DebugLevel without leaving the extension.

### Replay Debugger

- Open a log from the list and launch Apex Replay Debugger from the row action when you need step-by-step inspection.
- The extension is designed to make it easier to find the right log before you replay it.

### Select an Org

- Use the searchable org picker in **Apex Logs**, **Apex Tail**, **Debug Flags**, or **Custom Logs** to switch between authenticated orgs.
- The extension can also use your CLI default org.

## Commands

- `Electivus Apex Logs: Refresh Logs` (`electivus.apexLogViewer.logs.refresh`)
- `Electivus Apex Logs: Select Org` (`electivus.apexLogViewer.org.select`)
- `Electivus Apex Logs: Tail Logs` (`electivus.apexLogViewer.tail.start`)
- `Electivus Apex Logs: Execution Map` (`electivus.apexLogViewer.log.openMap`)
- `Electivus Apex Logs: Show Extension Output` (`electivus.apexLogViewer.output.show`)
- `Electivus Apex Logs: Refresh Custom Logs` (`electivus.apexLogViewer.customLogs.refresh`)
- `Electivus Apex Logs: Open Custom Logs in Editor Area` (`electivus.apexLogViewer.customLogs.openEditor`)
- `Electivus Apex Logs: Configure Custom Logs Sources` (`electivus.apexLogViewer.customLogs.configure`)

The three Custom Logs commands appear once `electivus.apexLogViewer.customLogs.enabled` is on.

## Settings

- `electivus.apexLogViewer.logs.pageSize`: logs fetched per page.
- `electivus.apexLogViewer.logs.processingConcurrency`: concurrent head requests.
- `electivus.apexLogViewer.logs.columns`: reorder, hide, or resize list columns.
- `electivus.apexLogViewer.tail.bufferLines`: max in-memory tail lines.
- `electivus.apexLogViewer.customLogs.enabled`: show the experimental Custom Logs panel and commands (off by default).
- `electivus.apexLogViewer.logging.trace`: verbose extension logging to the output channel.

Previous `sfLogs.*` and `electivus.apexLogs.*` keys are not aliases and are not migrated automatically.

See [docs/SETTINGS.md](docs/SETTINGS.md) for the full configuration reference.

## Troubleshooting

- **Search is not finding the text I know is in the log**
  Run **Refresh Logs** first, then scroll to load more rows if needed. If the log still is not in the current local set, use **Download all logs** to bring the rest of the org backlog into the workspace search cache.
- **No orgs detected**
  Authenticate with `sf org login web` and verify with `sf org list`; the extension lists orgs and gets their access tokens through `sf`, and never reads the auth files itself.
- **Asked to log in again after a session renewal**
  In orgs whose connected app rotates refresh tokens, update the Salesforce CLI to 2.157.8 or newer. Older CLIs drop the new refresh token after a refresh, so the next refresh fails with `invalid_grant`. When the extension asks for a new login with such a CLI, its message names the installed release and how to update it.
- **Replay Debugger does not launch**
  Install the Salesforce Extension Pack or the standalone Apex Replay Debugger extension.
- **Behind a corporate proxy**
  Salesforce requests use the `http.proxy` user setting (credentials go in the URL, as `http://user:password@proxy.company.com:8080`), and skip the hosts in `http.noProxy`. With `http.proxy` empty, they use the `HTTPS_PROXY` or `HTTP_PROXY` variable VS Code started with; with `http.noProxy` empty, they skip the hosts in `NO_PROXY`. With `http.proxySupport` set to `off`, only the variables apply. Each proxy must be an `http://`, `https://`, `socks://` or `socks5://` URL with a host, such as `http://proxy.company.com:8080`, and no port 0. An `http://` or `https://` proxy URL takes no path; a SOCKS URL's path, query and fragment are ignored. When the proxy for a protocol is anything else, such as `proxy.company.com:8080` or a `socks://` with no host, Salesforce requests over that protocol fail with an error that names `http.proxy` or the variable, and they are never sent direct. A valid `HTTPS_PROXY` still carries https requests when `HTTP_PROXY` is not a full URL. System proxy settings, PAC files, `http.proxyStrictSSL`, `http.proxyAuthorization` and the proxy sign-in prompt do not reach these requests. The `sf electivus` plugin uses `HTTPS_PROXY`, `HTTP_PROXY` and `NO_PROXY`. The `sf` commands that the extension runs to list orgs and get access tokens receive `http.proxy` and `http.noProxy` as `HTTPS_PROXY`, `HTTP_PROXY` and `NO_PROXY`; with `http.proxy` empty, they keep the variables VS Code started with. Apex Tail streams through a separate client that these settings do not change.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for development setup and [docs/PUBLISHING.md](docs/PUBLISHING.md) for the release flow.

Useful local commands:

- `pnpm run build`
- `pnpm run test:unit`
- `pnpm run test:integration`
- `pnpm run test:e2e`
- `pnpm run docs:screenshots`

Additional docs:

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- [docs/CUSTOM_LOGS.md](docs/CUSTOM_LOGS.md)
- [docs/TESTING.md](docs/TESTING.md)
- [docs/PUBLISHING.md](docs/PUBLISHING.md)
- [docs/TELEMETRY.md](docs/TELEMETRY.md)

## Privacy & Security

- Source code and Apex log content are not sent in telemetry.
- Tokens are not logged by default.
- When `electivus.apexLogViewer.logging.trace` is enabled, review extension output before sharing it externally.
- The extension reuses your existing Salesforce CLI authentication and reads downloaded logs locally.

## Telemetry

The extension may emit minimal, anonymized usage and error telemetry to improve reliability and performance. Telemetry respects VS Code's `telemetry.telemetryLevel` setting and is disabled automatically in Development and Test modes.

## License

MIT © Electivus
