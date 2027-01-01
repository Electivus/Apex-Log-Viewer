# Execution Map

The Execution Map opens one Apex log in an editor tab and draws what called what, with what each component used of one limit. It also lists the transactions that the log launched, when their logs are near.

## Sub-features

- `map-open` opens a tab titled `Execution Map: <fileName>`. The map carries `data-testid="execution-map"`, which `h.frameWith('[data-testid="execution-map"]', 60_000)` waits for. Each component is a card, `[data-card]`. The same log again reveals the tab and looks for nearby logs again.
- `map-limits` chooses the limit at the top: `SOQL`, `Rows read`, `DML`, `Rows written`, `CPU`, `Callouts` or `Time`. The cards, arrows, cascade and lanes then show that limit. `Limits of` appears only when the log has a package with limits of its own.
- `map-views` switches `Map`, `Cascade` and `Lanes`. In `Map` and `Lanes`, `Entities` groups classes under the object or entry point that ran them, and `Classes` shows each class.
- `map-details` opens the details of a card: its own use, its queries and writes, what calls it and what it calls. Escape closes them.
- `map-findings` lists what to look at first behind `<n> findings`. Choosing one selects its component and its limit.
- `map-cycle` is the button `Cycle: <n>`, with ` · <n> with no log linked` when no log here could be linked to a launched job. It opens the execution cycle. Choosing a transaction shows its map. In a wide tab the cycle opens by itself when the log launched something.
- `map-download` is `Get nearby logs from the org`, in the cycle. It downloads the logs that started within 10 minutes of the opened one and adds them to the cycle. A notification shows the progress and has a cancel button.
- `map-language` shows everything in VS Code's display language: English, or Portuguese for `pt-br` (`Mapa de execução`, `Cascata`, `Raias`, `Ciclo: <n>`, `Buscar logs próximos na org`).

## How to get to it (user POV)

- In the Log Viewer, click `Execution Map`.
- With the Log Viewer as the active tab, or an Apex `.log` file active in a text editor, run `Electivus Apex Logs: Execution Map`.
- With an Apex `.log` file open as text, use its `Execution Map` CodeLens or editor-title button.

## Driving it with verify steps

Preconditions:

- Baseline from `README.md`. The seeded log is one anonymous execution, so its map has a single card and no cycle. It proves `map-open` only.
- For the rest, use an org whose logs cross several objects and launch jobs. Set the trace flag to `APEX_CODE` and `SYSTEM` at `FINE` or higher, or methods and job names are missing and the map says so.

- **Open.** After `logs-open-viewer`, run the palette command with the viewer on screen. Assert `[data-card]` and that `h.toasts()` has no warning.
- **Cycle and download.** The Logs panel downloads the bodies of its rows in the background, so wait for `Logs: background sync finished` in the extension's own log. Then close the map, delete every file in `apexlogs/orgs/<user>/logs/` except the opened log, and open the map again. The button reads `Cycle: 1 · <n> with no log linked`. Click `Get nearby logs from the org`, and assert the new count and the files in the day folder.
- **Views.** Click `Cascade`, `Lanes` and `Map`, and another limit, with a shot of each. Compare the total at the top with the `LIMIT_USAGE_FOR_NS` block of the raw log.

## Gotchas

- With the bottom panel open the tab is about 840x340. Close the panel for a shot of the whole map.
- Card text breaks between words, so match `getByText` against the card's `title` or a short name.
- A job is linked by its class name and time. `Another transaction could have launched it too.` and `matched by time only` are expected on logs that do not say more.
