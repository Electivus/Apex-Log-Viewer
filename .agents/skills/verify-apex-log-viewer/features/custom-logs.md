# Custom Logs

Custom Logs lists application logs that an org keeps as records, usually Nebula Logger's `Log__c` and `LogEntry__c`, or a team's own object such as `App_Log__c`. A list row opens a transaction viewer in an editor tab. The viewer shows the transaction's entries, the long fields of one entry, JSON payload columns and a button to the Apex debug log of the same request. Nebula, unlocked or managed, needs no configuration. Any other object is mapped in `sfdx-project.json` under `plugins.electivus.customLogs`.

Custom Logs is experimental and off by default: the panel tab, the commands and the host code exist only while the workspace setting `electivus.apexLogViewer.customLogs.enabled` is `true`. Turn it on before any other recipe here.

## Sub-features

- `custom-logs-setting`: with the setting off (the default) the bottom panel has no `Custom Logs` tab and the Command Palette has no Custom Logs command. Writing `true` into the workspace settings adds both without a reload, and writing `false` removes both and closes an open Custom Logs editor tab, its transaction viewers and its long-field tabs. A window reload never restores a long-field tab, with the setting on or off. A window reload also closes the transaction viewers and the editor tab. With Custom Logs enabled, **Developer: Restart Extension Host** closes the old list editor and transaction viewer tabs when the feature activates again. Long-field text tabs stay open. Open the record again to get a working viewer. See the [host-restart check](./README.md#editor-tabs-after-an-extension-host-restart).
- `custom-logs-list`: the `Custom Logs` bottom-panel tab lists the selected org's entries newest first, 200 at a time (`Load more`). The status bar counts them (`6 rows loaded`). On Nebula each row is one `LogEntry__c`, with the columns `Time`, `Level`, `Message`, `Origin`, `User`, `Log` (the `Log__c` name, `Log-000279`), `Origin Type`, then `Log: System Mode`, `Log: Transaction Scenario Name` and `Log: Status`. Logger system messages (`Nebula Logger - Saving …`) are hidden, and the status bar adds `1 logger system message hidden`. Selecting a row shows a `Log` region with the log's name, `Started`, `Worst level`, `Entries` and columns. Double-clicking any entry of one log opens the same `Custom log: Log-000279` tab.
- `custom-logs-empty`: an org without a ready source shows `custom-logs-empty` with `No custom log source is ready in this org. Install Nebula Logger, or map your own log object in sfdx-project.json.` and one line per built-in source, such as `Nebula Logger is not installed in this org.`. Mapping errors in `sfdx-project.json` appear there under `Configuration issues`, and above the list (`custom-logs-config-issues`) while another source is ready.
- `custom-logs-source`: one `Source` picker (`custom-logs-source`) appears only when the org has several ready sources. A source switch clears the rows, the search and the sort and loads that source's first page. The first load prefers a source the panel already showed, then the core default (the only implicit record source), then the first ready record source, and only then a ready event source. The first time you show an event source, the strip says `Not capturing.` Refreshing or reopening the same panel keeps your choice. After `Stop`, the button reads `Start` instead of `Start live capture`. The CLI never picks an event source by default.
- `custom-logs-search`: `Search loaded rows` narrows the loaded rows as you type, with no request. Every word must occur in the row: its message, level, origin, user, ids, time, record column values (never their API names), JSON paths and values, or the same fields of its log, so `Log-000` finds every Nebula entry. Quotes and operators are plain text. The status bar says `N of M loaded rows match`, plus `Load more to search older rows` while there are more pages and some rows do not match. `/` focuses the box and `Clear search` empties it. The transaction viewer searches its entries the same way (`Search entries…`), but not their ids or times.
- `custom-logs-filters`: the `Filters` button opens `Level`, `Logged by` and `Time` selects and `Clear filters`. Each change posts the whole server filter and reloads the list, from Salesforce or, for an event source, from the event store; the popover says which. During a live capture, a change of `Level` or `Logged by` also restarts the subscription, which opens a `notCapturing` gap; `Time` does not. `Level` and `Logged by` show only when the source's `entryCapabilities` allow them. `Logged by` lists every user of the pages loaded since the org and source were chosen, so it keeps the other users after one is picked; a change of org or source forgets them. The button shows a badge with the number of filters set. Below them, the `Show logger system messages (N)` switch (`custom-logs-show-system`) lists the hidden system messages without a request; it is saved with the search and counts in no badge.
- `custom-logs-sort`: clicking a column header sorts the loaded rows ascending, then descending, then back to the loaded order (`aria-sort` on the header).
- `custom-logs-json-columns`: the mapping's `payload.columns` are locked columns, labelled with the JSON path and a `{}` marker. A JSON column's header has a `Column menu for <path>` button with `Sort ascending`, `Sort descending` and, for a locked column, `Hide column`. Hiding does not change `sfdx-project.json`, and switching the source and back shows the column again. `+ Field` adds any discovered JSON path as a column, and that choice is stored in workspace state, never in `sfdx-project.json`. The list and the transaction viewer of one source share the added columns: one added in either shows in the other's next answer, and neither drops the other's. The row detail lists the payload's values, each with a `+ Column` toggle (`✓ Column` once it is a column), and `Open full payload`. Rows whose payload is not JSON show `invalid JSON` or `plain text`, and the search finds no payload text in them.
- `custom-logs-config-refresh`: any change to `sfdx-project.json` on disk re-resolves the sources and reloads the page within a few seconds, without a restart. The `Configure` gear and the command `Configure Custom Logs Sources` open the file at the mapping.
- `custom-logs-editor-area`: `Open in editor` and `Electivus Apex Logs: Open Custom Logs in Editor Area` open the same list in an editor tab, which has no `Open in editor` button.
- `custom-logs-status-bar`: while a capture started by this window runs, the status bar shows `Custom Logs: <source> · Connecting`, `Live`, `Reconnecting` or `Standby`, also with the panel hidden. It also reads `Standby` when nobody pressed `Start` here and the window only shows a source that another process captures. Clicking it offers `Show Custom Logs` and `Stop capture`, which stops the capture as the strip's Stop does. When the panel and the editor tab capture different sources, it reads `Custom Logs: N captures`, and `Stop capture` ends them all. The item hides when the capture stops, and has no palette entry.
- `custom-log-viewer`: double-click (or Enter on) a row. The viewer selects that entry, `[data-entry-id="<row id>"][aria-selected="true"]`, scrolls it into view and lists its long fields. It turns on `Show logger system messages` for a system entry and drops only the level chip, long-field chip or search that hides the entry. Opening another entry of the same log reveals the same tab and moves the selection. An entry past 10,000 delivered entries shows `custom-log-focus-notice` (`The entry you opened comes after the N loaded entries. Use Load more to reach it.`) until `Load more` brings it in, and a deleted entry shows `The entry you opened is no longer in this log.`. The viewer header has the level, `Transaction <id>` and `Request <id>`, the `Open Apex log` button or a hint, and `Refresh`. Level chips count the entries. Entries whose message starts with the mapping's `systemMessagePrefix` are hidden behind the `Show logger system messages (N)` switch.
- `custom-log-long-fields`: selecting an entry lists its long fields under `Long fields` with a state (`TEXT`/`JSON` with `Open`, `empty`, `hidden by your permissions`). `Open` shows the value in a read-only editor tab, named `<Field> - <Log> #<sequence>.txt` or `.json`.
- `custom-log-apex-link`: `Open Apex log` opens the real ApexLog in the Apex Log Viewer. Without a link the hint says which case it is: `No Apex debug log for this request: no trace flag was active, or Salesforce already deleted it.`, `This log has no request id, so it cannot be linked to an Apex debug log.`, `You cannot read debug logs in this org.` (the user cannot query `ApexLog`), or, on an event source only, `Could not reach the org to look up the Apex debug log for this request.` (the lookup failed, for example offline). On a record source a failed lookup fails the whole read, and the viewer says `Could not load the log`.

## How to get to it (user POV)

- Turn the setting on: `node $V run custom-logs-setting` (it writes `electivus.apexLogViewer.customLogs.enabled` into the session workspace's `.vscode/settings.json`, which is what a user edits). `'{"enabled":false}'` turns it off and `'{"enabled":null}'` removes the key.
- Run `Electivus Apex Logs: Refresh Custom Logs`, run `Custom Logs: Focus on Custom Logs View`, or click the `Custom Logs` tab in the bottom panel.
- Run `Electivus Apex Logs: Open Custom Logs in Editor Area`.
- Run `Electivus Apex Logs: Configure Custom Logs Sources`.

## Driving it with verify steps

Preconditions:

- The setting is on (see above). `h.customLogsFrame()` fails at once while it is not.
- A harness scratch has no Nebula Logger, so map a standard object it has. Write the mapping into `<session.workspacePath>/sfdx-project.json` from a step, never into the repo's file. Seeding still runs, so the Apex link works. Nebula itself needs `start --target-org <alias>` on an org that has it (no seeding, read-only).

Add the following `Account` mapping as an item in `plugins.electivus.customLogs.sources`. It exercises entry-only lists, grouped entries, level and JSON filters, long fields, system messages and Apex-log linking. It does not prove Nebula transaction headers, roll-up counts, truncation flags or restricted-user permissions. Pagination needs enough records to cross the page boundary. Create records with a unique run token in `AccountNumber` through `h.tooling.executeAnonymousApex(auth, apex)`. Delete only records with that token when the drive ends, including after a failure, and query again to confirm removal:

```json
{
  "id": "alv-accounts",
  "label": "ALV accounts",
  "entry": {
    "object": "Account",
    "fields": {
      "time": "CreatedDate",
      "message": "Name",
      "level": "Rating",
      "user": "CreatedBy.Username",
      "transactionId": "AccountNumber",
      "requestId": "Site",
      "order": "NumberOfEmployees"
    },
    "details": ["BillingStreet"],
    "payload": { "field": "Description", "columns": ["http.status"] },
    "systemMessagePrefix": "ALV-SYS"
  },
  "levels": { "Hot": "ERROR", "Warm": "WARN", "Cold": "INFO" }
}
```

Set `Site = Request.getCurrent().getRequestId()` on records inserted by the same anonymous Apex: that value equals the run's `ApexLog.RequestIdentifier`, so `Open Apex log` links. Give two or three records the same `AccountNumber` to make a multi-entry transaction, start one `Name` with `ALV-SYS` for the system-message switch, and set `Description` to JSON (`{"http":{"status":503},"orderId":"A-2"}`), plain text and broken JSON across the rows. A second source on `Case` (`time: CreatedDate`, `message: Subject`) makes the `Source` picker appear.

- **Canned step.** `node $V run custom-logs-open-viewer '{"title":"<text in the row>","openApexLog":true}'` sets `Search loaded rows` before waiting for a row and closes an open filters popover, so a restored search or open popover cannot block the requested entry. It opens that row and optionally its Apex log, and requires the viewer to select and show that row's entry. It scopes the viewer by the row's `Log` column and empties the search on success or failure. Without a title it clears any restored search before selecting a row. Pass `"rowId":"<record id>"` to pick the row by id, and `"source":"<label>"` to switch source first.
- **List.** `h.customLogsFrame()` returns the list webview. Rows are `[data-row-id="<recordId>"]`. In the short panel, scroll to the row before the shot or narrow the list with `Filters` → `Level` → `ERROR and above`. To show more rows, run `h.runCommand('View: Toggle Maximized Panel')`.
- **Search.** Fill `getByRole('searchbox', { name: 'Search loaded rows' })`; no Enter is needed. Read the count from `locator('footer[role="status"]')`: the capture strip and the loading overlay are `status` elements too. Empty it with `getByRole('button', { name: 'Clear search' })`.
- **Filters.** Click `getByTestId('custom-logs-filters-button')`. The popover renders outside the toolbar, so look its selects up in the same frame by test id: `custom-logs-filter-minLevel`, `custom-logs-filter-user`, `custom-logs-filter-since`. Each is a Radix select: click it, then `getByRole('option', { name })`. The badge is `custom-logs-filters-count`. Click `custom-logs-filters-button` again and require `aria-expanded="false"` before a list shot or a row click. Escape can close the inner select while leaving the filters popover open.
- **Source and columns.** `getByTestId('custom-logs-source').click()` then `getByRole('option', { name })`. `getByTitle('Add a JSON field as a column')` opens the picker; click the path's text in it (`getByText('orderId', { exact: true }).last()`).
- **Mapping edit.** Write `plugins.electivus.customLogs` into the workspace `sfdx-project.json`. The `Source` picker appears within a few seconds and the list keeps the source on screen.
- **Viewer.** Un-maximize the panel and click the `Custom log: <title>` editor tab before you drive a viewer, because a maximized panel and a background tab hide its controls. `h.customLogViewerFrame(timeoutMs, title)` scopes by the title the header shows when several viewers are open. Entries are `[data-entry-id="<id>"]`, the selected entry's panel is `custom-log-entry-detail`, and each long field is `entry-field-<key>`. Its button displays `Open`, but its accessible name includes the field label, such as `Open Billing Street`.
- **Scroll the list and viewer.** Give one `AccountNumber` enough entries to overflow the grid, and map enough payload columns to scroll sideways. Focus the list's `getByRole('grid')` and press ArrowDown until the list scrolls. The header stays at the top, above the selected row. Scroll sideways over a cell and check that its column header moves with it. Press Enter with the grid focused. The viewer selects the same record (`data-entry-id` matches the list's `data-row-id`). Repeat the scroll checks in the viewer's grid.
- **Detail entry points.** A single click on a list row opens `custom-log-row-detail`; its `Open log` button opens the transaction viewer. In the viewer, check `Search entries…` and the `Show logger system messages` switch against the fixture's known entries. These are separate from opening a list row with a double-click.
- **Long field.** The fields load after the entry is selected (`Loading fields…`), so wait for `entry-field-*` to appear. After `Open`, the editor tab named after the field is active and not dirty (`.tabs-container .tab.dirty` count 0). Read its text from `.monaco-editor .view-lines`.
- **Apex link.** With a linked log, `Open Apex log` opens `Apex Log: <07L id>.log`. `custom-log-apex-hint` holds the explanation otherwise.
- **CLI cross-check.** `node $V sf -- custom-log sources --json` lists every source with its `state` and `capabilities.apexLogLink`. With two ready record sources, `custom-log list` needs `--source <id>` and fails without it (`Several log sources are ready (…). Pass one with --source.`). Event sources never count as implicit candidates. Use `custom-log list --source <id> --entries --min-level ERROR --json` to match the panel, which always lists entries.
- **Entry and transaction ids.** For a source with a transaction header, such as Nebula, `--entries` returns the entry id in `row.id` and its transaction in `row.log`. Pass `row.log.id` to `custom-log get --source <id> --log-id <transaction id> --json` and `row.id` to `custom-log entry --source <id> --entry-id <entry id> --json`. Without `--entries`, that source lists transaction headers. For entry-only and event sources the flag does not change the rows, and `get` takes `row.id`.
- **Links and payloads.** `get` returns `apexLog.state` as `linked`, `notFound`, `unavailable` with a `reason` of `noAccess` or, on event sources only, `offline`, or `noRequestId`, matching the viewer. `custom-log list --entries --payload-fields msg,metrics[].name` keeps only those paths in each row's `payload.values`, where `[]` matches every index (`metrics[0].name`).

To verify the transaction-header distinction without Nebula, add a second temporary mapping to the same `sources` array:

```json
{
  "id": "alv-account-contacts",
  "transaction": {
    "object": "Account",
    "fields": { "startTime": "CreatedDate", "name": "Name" }
  },
  "entry": {
    "object": "Contact",
    "parent": "AccountId",
    "fields": { "time": "CreatedDate", "message": "LastName" }
  }
}
```

Create a uniquely tagged Account and two Contacts linked to it. Default CLI list returns the Account, while `--entries` and the panel return the Contacts with the Account in `row.log`. Open a Contact and require the viewer to select it. Delete and re-query the tagged Contacts and Account in cleanup. This checks generic transaction sources, not Nebula-specific fields or permissions.

## Gotchas

- The LoggerEndUser permission set cannot query `ApexLog`, so its viewer says `You cannot read debug logs in this org.` instead of the trace-flag hint. An admin whose request has no ApexLog sees the trace-flag hint. Both are correct, so check which user the session runs as before reading the hint.
- Describe omits the fields an end user cannot read, so the entry's fields show `hidden by your permissions` while the `Has*` chips (`StackTrace 3`) still count them.
- The list orders by `CreatedDate`, but the Time column shows the mapped start time, so two logs a few seconds apart can look out of order.
- Both grids mount rows in and near the viewport. A row locator can match outside it. Use the footer (`200 rows loaded`) for the list's loaded count, not `locator.count()`.
- Turning the setting off closes the Custom Logs editor tab, the transaction viewers and the long-field tabs, and the panel falls back to another tab (the Terminal opens when no other Electivus tab was active). Turning it on again starts from a fresh provider, so the selected org and source come from the defaults.
- The first column of a list is `Time`, then `Level`, `Message`. A mapped payload column is labelled with its JSON path and a `{}` marker.
- A harness scratch keeps a few template records (an `Account` named `Sample Account for Entitlements`, two `Case` records), so a mapping on a standard object lists them too.
- Entries of a transaction page in 200s, and the header payload and entry long text are never sent to a webview, so do not look for them in the DOM. Check the editor tab instead.

## Platform event sources

A source mapped under `event` instead of `entry` shows platform events that no record keeps (Nebula's `LogEntryEvent__e` when it does not persist, or a team's own `App_Log__e`). After `Start live capture`, core subscribes to the events published from then on while the panel shows the source, stores the non-null payload fields under `apexlogs/orgs/<org>/events/<object>/`, and the table reads that store, newest first. A strip above the table shows the capture state.

The event object must be a custom platform event (`__e`). A standard event such as `BatchApexErrorEvent` is rejected with `invalidValue`, and a harness scratch has no custom event, so these recipes need the dedicated `alv-events` org: start the session with `node $V start --target-org alv-events` (no lease, no seeding). Never publish into a harness org: publishing `LogEntryEvent__e` into Nebula persists into `Log__c`. `docs/TESTING.md#platform-events-org-custom-logs-capture` describes the org and its three events.

The org is a scratch that lives 30 days. Before `start`, run `sf org display --target-org alv-events --json`: once it has expired, `status` is `Deleted`, and nothing below can run until `node scripts/events-org.mjs ensure` creates a new one. That needs a Dev Hub alias (`SF_DEVHUB_ALIAS` or `--dev-hub`) that this CLI home has authorized; `doctor` only checks that the variable is set. `result.devHubId` in the same output is the username of the hub that owned the expired org; `--dev-hub` refuses a username, so look its alias up in `sf alias list`.

If `scripts/events-org.mjs` cannot resolve `@salesforce/core` on a frozen install ([#1689](https://github.com/Electivus/Apex-Log-Viewer/issues/1689)), point `NODE_PATH` at the plugin's dependency directory, for every command of that script and for the events session: they all connect through that package. For the session, set it on `start`, not `run`, because the host launches the publisher.

```bash
NODE_PATH="$PWD/packages/sf-plugin/node_modules" node "$V" start --target-org alv-events
```

To see an event source that reads each item of a JSON array field as its own row, publish with `node scripts/events-org.mjs publish --count N --transaction-id T --payload-entries M`: `Payload__c` becomes an array of M entries plus a metric item and `Stack_Trace__c` an array of one entry of another transaction. The `events-entries` step maps and checks it.

- **Not started.** Showing the source reads the store and the allowance and subscribes nothing. When no other process holds the lease, it also deletes the stored day directories older than `eventRetentionDays` (in `plugins.electivus.customLogs`, 1 to 365, default 30). The strip says `Not capturing. Live capture stores the events published from the moment it starts, never earlier ones.`, the note `Each event counts against the org's daily delivery allocation (about R of M left); this run stops after about B deliveries.`, and one button, `Start live capture`. B is half of what remains (R). When Salesforce does not report the allowance, the `(about R of M left)` clause is empty and B is 5,000, so `events-capture` fails its note assertion. A project whose only ready source is an event source opens on it by itself, because the Source picker appears only with two ready sources.
- **Live.** The strip is `[data-testid="custom-logs-capture"]` and `data-state` is its state: `stopped`, `connecting`, `live`, `reconnecting`, `failed`, `standby`. `Live` carries the tooltip `Receiving the events published from now on. Earlier events are never fetched.` as its `title`. Rows are `[data-row-id]`.
- **Stopped and standby.** A run that spent its budget stops with `Paused: this run spent its delivery budget (about B deliveries of the org's daily allocation). Start to capture new events again.` A Start while another process holds the lease goes to `standby`, and so does just showing the source, which then falls back to `Not capturing.` when that process ends: `Another <surface> (pid <pid> on <host>) is capturing; new events appear here.`, with a note on deleting a stale `capture.lease`. The table then shows the rows that process stores, polled every 2 s. Seen live with `custom-log capture --follow` holding the lease: two published events appeared, Stop during standby showed `Stopped`, and after Ctrl-C on the CLI the panel took the lease and reached `Live` within about 18 s (two runs). The panel always follows, so it has no `Captured elsewhere` strip. That outcome, `capturedElsewhere`, belongs to a drain: `custom-log capture` without `--follow` returns it at once, with `delivered: 0` and exit code 0. A failure reads `Capture failed: <message>`, except a spent daily allocation: `Salesforce's daily event delivery limit is used up. Start again later to capture the events published from then on.`
- **Gap.** The list named `Possible gaps in the stored events` holds lines such as `Events after <time> may be missing (<reason>)`, or the `between`, `before` and bare `Some events may be missing` forms. Stop a live capture, publish an event, then press `Start`: the new run opens a `notCapturing` gap after the newest stored event, `(nothing was capturing, and live capture never fetches earlier events)`, and the event published while stopped never reaches the store. A stored event newer than the last one before the gap closes it. Resubscribing opens the same kind of gap. A connection that recovers without a new subscription does not.
- **Retention.** After `events-capture`, turn Custom Logs off. In the session workspace, copy the stored `<YYYY-MM-DD>` day directory under `apexlogs/orgs/<org>/events/<object>/` to a date 40 days back and to one 20 days back. Turn Custom Logs on and show the source without pressing Start. The strip says `Not capturing.`, the 40-day copy is gone and the 20-day copy stays.
- **Status bar.** `page.locator('.statusbar-item', { hasText: 'Custom Logs:' })`. Click it, then a row of `div.quick-input-widget`. Under `--follow` holding the lease it reads `Standby`.
- **Steps.** `events-capture` and `events-gap` do the above and screenshot each state. They refuse to run unless the session org is `alv-events`, and they time out waiting for `stopped` while another process, such as a [login service](./sf-cli.md), holds the lease in the session workspace. `events-gap` runs after `events-capture`, on the same object. After reaching `Live`, both stop capture and wait for `capture.lease` to disappear, even if a later check fails. If Start times out, run `doctor` and check the strip and lease before retrying. To repeat the initial `Not capturing.` check, turn Custom Logs off first with `node $V run custom-logs-setting '{"enabled":false}'`. They share `steps/lib/events.mjs`, which the host imports once per session: after editing it, `stop` and `start` again.
- **CLI.** `sf electivus custom-log capture --source <id> --json` listens for new events into the same store and stops at `--max-time` (default 120 s, at most 3600) or when the run has spent about half of the remaining allocation (5,000 deliveries when Salesforce reports none). No flag fetches earlier events. `--follow` runs until Ctrl-C or the delivery budget runs out. It prints matching rows as they arrive unless you pass `--json`, which prints only the final result. The `--json` result carries `allowance` (`remaining`, `max`, `budget`) for every run that connected. A drain that finds the lease held stops at once with `capturedElsewhere`, no `allowance`, and `holder` (`surface`, `pid`, `host`, `since`) naming the capturer, for example a VS Code window whose hidden panel still shows the event source. It spends the allocation, has no preview, and refuses a source that is not ready with `CUSTOM_LOG_SOURCE_UNAVAILABLE` (seen live: `Log source "nebula-events" is not available: not installed.`).

Gotchas:

- Stop answers at once, but the run still writes its last position. A step that edits `checkpoint.json` waits for `capture.lease` to disappear first (`waitForRunToEnd`), or the run overwrites the edit.
- The bottom panel hides rows from a screenshot. `events-*` maximize it; re-running them does not toggle it back because they check the panel height first.
- The `Time` column shows the mapped `Logged_At__c` in the machine's time zone, and `stored since` too.
- Search the event store with `rg --no-ignore -g '*.ndjson' <text> <eventsRoot>`.
