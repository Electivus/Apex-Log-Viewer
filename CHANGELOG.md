# Changelog

## Unreleased

### Features

- **Execution Map**: see one Apex log as a map of what called what, like the service map of an APM. Each card shows what an entry point, object, trigger, flow, Integration Procedure, managed package or callout used of a limit on its own, and each arrow shows the calls and what they used from there on. Pick SOQL, rows, DML, CPU, callouts or time at the top. **Cascade** shows the same transaction step by step, **Lanes** shows it over time, and the findings list what to look at first, such as a query that repeats or a limit that is close. Open it with **Execution Map** in the Log Viewer, above an Apex `.log` file, or from the Command Palette.
- Execution Map: the **Cycle** lists the queueable, future and platform event transactions that the log launched, when their logs started within 10 minutes of it. A job that the log does not name, such as a `@future` method, is linked only when it started within about 30 seconds after the transaction that launched it ended. Select one to see its map. **Get nearby logs from the org** downloads the ones that are missing.

### Fixes

- Logs, Tail, Custom Logs and Replay: a log you open is now stored under the day it started. When it was not on disk yet, it used to go to `apexlogs/orgs/<org>/logs/unknown-date/`. Open such a log again to get it in its day folder.

## [0.60.1](https://github.com/Electivus/Apex-Log-Viewer/compare/v0.60.0...v0.60.1) (2026-12-28)

Stable patch release with two fixes, one in Logs and one in Debug Flags.

### Fixes

- Logs: after **Developer: Restart Extension Host**, the panel searches log bodies again for the text it restores in the search box. Rows that match only in the body used to stay hidden until you edited the text (#1692).
- Debug Flags: when the picked debug level is deleted, or you switch to an org that does not have it, the **Debug level** picker now selects a level that exists. It used to go blank with **Apply** still on, and applying failed. With no levels left, **Apply** is off (#1750).

## [SF Plugin 0.7.3](https://github.com/Electivus/Apex-Log-Viewer/compare/sf-plugin-v0.7.2...sf-plugin-v0.7.3) (2026-12-28)

Install or update with `sf plugins install @electivus/plugin-electivus@latest`.

### Fixes

- On Windows, `sf electivus custom-log service start`, `status` and `stop`, and the capture at sign-in, work where a policy blocks registry editing tools. The plugin calls the registry API through the `native-reg` module instead of running `reg.exe`. Services installed with 0.7.2 keep working. Errors now tell denied access from a value of the wrong type and from a native module that cannot load (#1746).
- `sf electivus debug-level get` exits 1 with `Debug level ... was not found.` when no level has the given `--id` or `--developer-name`, and `--json` prints the error as JSON. It used to exit 0, with no output under `--json` and an empty line without it (#1749).

## [SF Plugin 0.7.2](https://github.com/Electivus/Apex-Log-Viewer/compare/sf-plugin-v0.7.1...sf-plugin-v0.7.2) (2026-12-17)

Install or update with `sf plugins install @electivus/plugin-electivus@latest`.

### Fixes

- On Windows, new Custom Logs services register under the current user's `Run` key even if the Startup folder is missing or inaccessible. Existing shortcuts still work. Stop and start a service to switch it to the registry (#1716).

## [SF Plugin 0.7.1](https://github.com/Electivus/Apex-Log-Viewer/compare/sf-plugin-v0.7.0...sf-plugin-v0.7.1) (2026-12-14)

Install or update with `sf plugins install @electivus/plugin-electivus@latest`.

### Fixes

- On Windows, run `sf electivus custom-log service start`, `status` and `stop` from Git Bash or Command Prompt without PowerShell. Existing Startup shortcuts still work (#1698).

## [0.60.0](https://github.com/Electivus/Apex-Log-Viewer/compare/v0.58.0...v0.60.0) (2026-12-13)

Stable extension release with all changes since 0.58.0, including those shipped in the 0.59.x pre-releases. Custom Logs remains experimental and off by default. Set `electivus.apexLogViewer.customLogs.enabled` to `true` to show it.

### Features

- Custom Logs again supports `nebula-events`, `nebula-events-managed` and project event sources. Opening a source shows stored events without subscribing. The panel shows the run's delivery budget and, when available, the org's remaining daily allowance. Choose **Start live capture** to subscribe. Each delivery counts against the org's shared daily allocation. The status bar shows captures started in this window (#1688).
- Capture is live only, even after a reconnect. It never fetches earlier events. The panel marks gaps between runs or around reconnects where events may be missing. VS Code and the CLI share the local store under `apexlogs/orgs/<safe-org>/events/` and a capture lease per event object.

### Fixes

- Tail: with **Auto-scroll** off, pressing **End** no longer leaves the list blank during an animated scroll, as on Linux (#1681).
- Tail: with **Auto-scroll** off, a fast touch drag up over long lines no longer makes the lines jump ahead of your finger or leaves the top of the list empty (#1644).

### Maintenance

- The stable and pre-release workflows wait for the Marketplace and Open VSX to serve the new version. Reruns skip VSIX files already on Open VSX (#1656, #1657, #1659).
- Dependencies: the extension takes `@jsforce/jsforce-node` 3.13.4 and `undici` 8.14.0. The webview uses lucide-react 1.87.0, react-window 2.5.4 and tailwind-merge 3.7.3.

## [SF Plugin 0.7.0](https://github.com/Electivus/Apex-Log-Viewer/compare/sf-plugin-v0.6.1...sf-plugin-v0.7.0) (2026-12-13)

Stable release of `@electivus/plugin-electivus` on the npm `latest` dist-tag, with all changes since 0.6.1. Install or update with `sf plugins install @electivus/plugin-electivus@latest`.

### Features

- `sf electivus custom-log capture` returns with live-only capture. Choose an event source with `--source`. Each delivery counts against the org's shared daily allocation. The budget is about half of what remains, or 5,000 deliveries if Salesforce does not report the allowance. Capture checks the budget between responses, so the last response can take it over budget (#1688).
- Unlike the command in 0.5.0 and its previews, `capture` has no `--initial` flag and never replays earlier events, even after reconnecting. Without `--follow`, it listens for up to `--max-time` seconds (120 by default) and no longer returns a `quiet` outcome. A `notCapturing` gap means events may be missing.
- `custom-log list`, `get` and `entry` read stored events offline. The bundled Agent Skills search the store first and capture while you reproduce a problem.
- On macOS and Windows, `sf electivus custom-log service start` runs capture in the background now and at each login. Specify `--source` and `--target-org` and pass `--yes` to authorize recurring capture. Reaching the budget ends the run without an automatic retry. Use `service status` to check the job and `service stop` to remove it without deleting stored events (#1695).

## [SF Plugin 0.6.1](https://github.com/Electivus/Apex-Log-Viewer/compare/sf-plugin-v0.6.0...sf-plugin-v0.6.1) (2026-12-08)

Patch release of `@electivus/plugin-electivus` on the npm `latest` dist-tag. It fixes the version that `doctor` reports and the help of `sf electivus` and `tooling get`. No command, flag or output field is added or removed. Install or update with `sf plugins install @electivus/plugin-electivus@latest`.

### Fixes

- `sf electivus doctor` reports the installed plugin's version in `runtimeVersion`. Plugin releases 0.2.0 to 0.6.0 reported `0.0.0`, or, when `sf` ran inside an npm script, the version of the project that ran the script. The `apex-log-viewer-cli` Agent Skill reads this version before it relies on a command (#1649).
- `sf electivus --help` describes each topic, such as `log` and `custom-log`, by what its commands do together. It used to describe each with the summary of its first command, so `electivus log` read as a topic that only deletes logs. `sf electivus <topic> --help` opens with the same description (#1648).
- `sf electivus tooling get --help` names every form `--path` takes: a Tooling API path such as `sobjects/ApexLog/<id>`, a path that starts with `/`, or a URL on the org's instance. It used to name only a relative Tooling API path, and its summary called the command read-only although a GET can change the org (#1678).
- The bundled `apex-log-viewer-cli` Agent Skill no longer suggests `tooling get` for read-only work, since a GET can change the org. It still points to `tooling query` (#1678).

### Maintenance

- Dependencies: the plugin now requires `@salesforce/core` 9.6.0 or newer and `@oclif/core` 5.1.15 or newer. The bundled core takes `@jsforce/jsforce-node` 3.13.4 and `undici` 8.14.0 (#1614, #1620, #1663, #1671).
- Release: the SF Plugin Release workflow creates the GitHub release only after npm serves the new version's tarball. For 0.6.0 the release appeared while `sf plugins install` still could not download the package, for several minutes (#1650).

## [0.58.0](https://github.com/Electivus/Apex-Log-Viewer/compare/v0.56.1...v0.58.0) (2026-12-05)

Stable extension release with all changes since 0.56.1, including those shipped in the 0.57.x pre-releases. Custom Logs no longer reads platform events, and the extension needs the `sf` command. Read Breaking Changes before you update. Custom Logs remains experimental and off by default until `electivus.apexLogViewer.customLogs.enabled` is turned on. The Salesforce CLI plugin has its own stable release, 0.6.0, below.

### Breaking Changes

- Custom Logs no longer reads platform events, in the panel or in `sf electivus`. Every event delivered to a subscriber counts against the org's daily event delivery allocation, which the org shares with its integrations, so a log viewer that subscribes can leave them without deliveries. Removed: the `nebula-events` and `nebula-events-managed` sources, the `sf electivus custom-log capture` command, the panel's capture strip, first-use choice and live rows, the Custom Logs status bar item, and the local event store and its capture lease. Sources of `Log__c` and `LogEntry__c` records, project record sources, and Tail are unchanged. A project source with an `event` key, or `eventRetentionDays` in `plugins.electivus.customLogs`, no longer fails: `sources` and the panel report an `unknownKey` warning for the key, skip a source that has `event` and no `entry`, and load the other sources, and the JSON Schema marks both keys deprecated. An event store that an earlier release wrote under `apexlogs/orgs/<safe-org>/events/` is left on disk and no longer read; delete that folder when you no longer need it. To keep reading Nebula Logger's logs, let Nebula save them as records and use the `nebula` source. The bundled Agent Skills no longer capture events.
- Salesforce CLI: the extension needs the `sf` command. The deprecated `sfdx-cli` package, which installs only `sfdx` and has had no update since July 2023, no longer works with it. Install the current Salesforce CLI (`npm install --global @salesforce/cli`, or its installer), which installs both commands. When only `sfdx` is on the PATH, the extension's error now says so.

### Fixes

- Tail: with **Auto-scroll** off, a scrollbar thumb dragged fast no longer leaves part of the list empty for a frame. The list draws the rows in view and eight more above and below. When one move of the thumb took the view past those, the rest of the view stayed empty until the next frame, and the list already drew the new rows at once only when no drawn row was left in view, as after End. It now does so whenever the drawn rows no longer fill the view. Lines that arrive while the thumb is held were not the cause: the list gets longer and stays where it is (#1585).
- Tail: with **Auto-scroll** off, the lines you are reading stay where your scroll put them when long lines above them are shown for the first time. Until a line is shown, the list counts it as one row tall. Scrolling up over lines that wrap, with the wheel, a touchpad, the arrow keys or the scrollbar, used to push the lines in view down by the difference, and within a few steps out of the view. The browser now moves the scroll position by that difference itself, so the scrollbar thumb can go down a little while you scroll up. The same correction holds the lines in view when a few lines leave a full buffer while you scroll; a large batch that leaves during a scroll still moves the view (#1583).
- Tail: with **Auto-scroll** off and a line selected, new lines no longer scroll the list back to the selected line. The list still brings the selected line into view when you select a line or change the search or **Debug Only**. It now also does so when the Tail view is rebuilt and restores its selected line (#1607).
- Tail: when **Clear** and the three attempts to bring the view up to date all fail to reach it, the view no longer shows new lines on top of the cleared ones. Until the whole current state reaches the view, new lines are held back and sent with it, and each later update makes one more attempt to send it. The cleared lines used to stay, with the selected line and an enabled **Open Log**, until the view was hidden and shown again; now they stay only until the next update after delivery recovers. A replay that repeats the lines a paused Tail already shows no longer scrolls it back to the selected line. Logs and Custom Logs use the same recovery (#1599).
- Log Viewer: the errors shown when a log cannot be opened, read or shown as raw text are now translated, so a Portuguese (Brazil) VS Code shows them in Portuguese.
- Command Palette: **Show Extension Output** is translated too (**Mostrar Saída da Extensão** in Portuguese (Brazil)).
- Tail: pressing **End** in a paused list no longer leaves the viewport blank while the browser scrolls to the last rows (#1580).
- Custom Logs: the list and transaction viewer include the header in the accessible grid row count. Each visible row reports its position in the filtered results, even after scrolling (#1574).
- Logs: the Logs webview exposes its sticky header and virtualized rows as one named table, with a header for the actions column and logical positions for the displayed result set. Since #1566 the column headers and rows had no table, grid or list around them. **Tab** order, the sticky header and opening a log by click or keyboard are unchanged (#1573).
- Logs and Custom Logs: the column header and the rows now sit in one scroller, so the header cannot drift from the columns at any horizontal scroll position or scrollbar width, and the vertical scrollbar now spans the header row too. Keyboard selection and **Tab** focus, and the Custom Log Viewer's reveal of an opened entry, stop below the header instead of under it (#1408).
- After an extension host restart, the extension closes stale Log Viewer, Debug Flags, Logs and Tail editor tabs so you can reopen working tabs (#1542).
- Salesforce auth: the extension no longer reads or writes the Salesforce CLI's auth files. It gets an org's access token from `sf` when it first uses the org, and again only when Salesforce rejects the token, then retries the request once. The token stays in memory, and activation removes the access tokens that earlier releases cached in VS Code's global state, expired or not. The extension no longer refreshes or saves tokens; `sf` does, so the extension can no longer save a rotated-out refresh token over the one that a terminal `sf` command or another VS Code window saved, which made the next refresh fail with `invalid_grant` (#1449, #1451, #1453). It works with CLIs that have `sf org auth show-access-token` and with older ones that print the token in `sf org display`. In orgs whose connected app rotates refresh tokens, use `sf` 2.157.8 or newer: older CLIs bundle a `@salesforce/core` before 9.4.1, which can drop the new refresh token after a refresh, so their next refresh fails, and the extension now renews sessions through `sf`. When the extension asks for a new login and the installed `sf` is older than 2.157.8, the message names its release and how to update it; the version is read only then, and a `sf --version` that has not answered in 5 seconds no longer holds the message back. The org list comes from `sf org list auth` and is kept until the list is refreshed; an org that a view asks for by name and the list lacks is looked up again at once. The first use of each org and each renewal now run one `sf` command, which takes about a second; requests in between are as fast as before. On a CLI older than 2.136.6, the first release with `sf org auth show-access-token`, the first token lookup runs two: that command, then `sf org display`. What a failing `sf` command prints reaches errors and the output channel after its terminal control sequences are removed, with these replaced: values under secret-named keys such as `accessToken`; every token of 12 characters or more, without spaces, that the extension received from `sf` while the extension host runs, as written or percent-encoded (deactivating the extension does not release them; the host's exit does); and text shaped like a session id, a JWT, a refresh token or an SFDX auth URL, from `force://` to the `@`. A `%` followed by bytes that are not well-formed UTF-8 is not decoded and stays as written, where it matches only a held token with the same characters. Three cases cannot be recognized and are not replaced: a credential split across lines, held or not; a credential the extension does not hold that is re-encoded; and a held token with a `%` written as is that the characters after it make a well-formed percent-encoding, such as a token with `%41` in it or one that ends in `%` followed in the text by `41`, while other characters of the token are encoded. A token written all as is, or with each of its `%` encoded as `%25`, is found. Where held tokens begin or overlap one another in the text, all of each is replaced. Searching a text for the held tokens takes time that grows with the length of the text, and, for each character of a percent-encoding, with the logarithm of the held tokens' total length; the first redaction after a new token is held builds the search again, in time that grows with the total length of the held tokens (#1470). A held token inside text shaped like a JWT, a session id or a refresh token no longer keeps the rest of that text from being replaced (#1485). The `sf electivus` plugin is not part of this change: it runs inside `sf` with its own copy of `@salesforce/core`, reads auth in-process, and saves a refreshed token itself after Salesforce rejects a session, as any `sf` command does. These `sf` commands use the `http.proxy` setting when it is set.
- Salesforce CLI: if the extension cannot redact a failed command's output, it now reports the failure without including the output. The command used to leave the caller waiting indefinitely (#1579).
- Redaction: a value under a secret name, such as `accessToken=`, is replaced also when held tokens cover part of the name, including a held token that starts or ends with half of a surrogate pair. A held token that ends in the first half of a surrogate pair is found where the text has that half, and the replacement takes the whole pair. A percent-encoded line with many held tokens that share long beginnings is searched in time that grows with its length (#1545).
- Redaction: a secret-named value with nothing to close it, such as a `Bearer` value, is replaced to the end of a session id, JWT or refresh token that starts in it, also when the extension holds part of that text. A `Bearer` value stops at the first character a bearer token does not use, such as `%`, and the rest of a session id after it used to stay in errors and the output channel (#1497). Text that starts a JWT many times in one run of token characters, such as `eyJ-` repeated, is now searched in time that grows with its length, not its square: 160 kB of it took seconds before (#1498).
- Redaction: a JWT or refresh token, and a `Bearer` value in which a session id, JWT or refresh token starts, such as `Bearer abcdefghijkl00D…!…`, are replaced up to the first character that no credential holds. A credential holds letters, digits, `-`, `.`, `_`, `~`, `+`, `/` and `=` (the characters of a bearer token), the `!` of a session id, and `%`, written as is or percent-encoded. A JWT or refresh token followed by `%TAIL`, `%2FTAIL` or `~TAIL` used to leave that text in errors and the output channel, and so did a JWT with `=` padding before its dots. `%` and `/` are not checked further, so `<JWT>%INVALID_GRANT` and `<JWT>/INVALID_GRANT` are replaced whole. After a JWT or refresh token that no other rule covers, any other character ends the replacement and what follows stays as before: an error code after `|`, `:` or `#`, a JSON escape such as `\n` or `\"`, and the next parameter after `&`, as in `?opaque=<token>&status=403`. Every other rule replaces what it did: a session id still runs to the next space, quote, comma, semicolon or bracket, so `00D…!…|ERROR:INVALID_GRANT` loses the code and can lose the backslash of a `\"`, and a value named `refreshToken` in JSON still loses the backslash of a `\"` in it. Any other `Bearer` value still ends where it did: `Bearer authentication|DISABLED` in an Apex log keeps `|DISABLED`, and `WWW-Authenticate: Bearer scope=orders.v2.read|HTTP_403` keeps `|HTTP_403` (#1534).
- `sf electivus tooling get --path` accepts a path relative to the Tooling API, such as `sobjects/ApexLog/<id>`, as its help says. It used to fail with `TypeError: Failed to parse URL` and exit 10. Paths that start with `/`, such as `/tooling/...` and `/services/data/vXX.X/...`, and absolute URLs on the org's instance work as before.
- `sf electivus`: renewing a session that Salesforce rejected no longer loses the new tokens. The plugin now requires `@salesforce/core` 9.5.0 or newer, which the lockfile also moves to, from 9.2.0. Releases before 9.4.1 stamp auth changes with a clock that starts from the wall clock when the process starts and then counts on its own, so it can fall behind the wall clock that dates the auth file, and a save stamped earlier than the file keeps the file's values. A renewal then handed the expired access token back for the retry and kept the refresh token it had just replaced. In orgs whose connected app rotates refresh tokens, that refresh token no longer works, so the command failed with `invalid_grant` and the org needed a new login; in other orgs the command renewed again and again without end (#1463).
- Tail: once the buffer is full and older lines leave it, each line keeps the height measured for it. The list used to keep heights by position, so a line that had not been shown again took the height of the line that used to sit there, and the scroll height and the place of rows out of view were off until those rows were shown. Rows are also no longer created again on every update of the list: a row keeps its element while lines arrive and leave (#1407).
- Tail: reopening the panel or returning to it after new lines arrive keeps the same line selected if it remains in the buffer. If the line left the buffer, the selection clears instead of pointing to a different line (#1592).
- Tail: with Auto-scroll off and the view at rest, the line you are reading keeps its place when lines at the start leave a full buffer. Since the heights moved with their lines (#1407), the rows in view moved up by the height of each line that left, so the first line in view could stay for one update and jump two lines on the next. Everything else moves the view as before: a filter or search, the end of the list pulling the view back when the list shrinks (it does not come back), and lines that leave while you scroll, use a scroll key or hold the mouse button on the list (#1564).
- Custom Logs: after the extension host restarts with `electivus.apexLogViewer.customLogs.enabled` on, the transaction viewer and **Custom Logs** editor tabs of the earlier host close when the extension activates again. They used to stay open with nothing behind them: **Refresh** did nothing, and opening the same record added a second tab. VS Code hands such a tab to no extension after a restart, so the extension cannot bring it back to life. Open the record again.
- Custom Log Viewer: the notice for an opened entry past the loaded ones, and the hint for a search that matches no loaded entry, name the footer's **Load more** button (**Carregar mais** in Portuguese) instead of **Load more entries**.
- `sf electivus custom-log list --since` and `--until` refuse a date its month does not have, such as `2026-02-30`, with `INVALID_ARGUMENT`. They used to read it as a day of the next month, here `2026-03-02`, and list another window.
- Proxy: when the `http://` or `https://` proxy that `HTTPS_PROXY`, `HTTP_PROXY` or `http.proxy` names for https requests refuses the connection or cannot be connected to, Salesforce requests fail at once with an error that names that variable or setting, without the URL (#1438). `sf electivus` used to retry until `HTTP_TIMEOUT` and then report `Request was aborted due to timeout of 30 minutes`, and the extension reported `fetch failed` after about 25 seconds. A SOCKS proxy that cannot be reached, and a proxy for plain `http://` requests, which Salesforce does not serve, still show the earlier errors.
- Debug Flags: when **Apply** or **Remove** fails because the org's log storage is full, the hint names the menu items the panel shows, **Clear logs** → **Delete all org logs**, instead of **All org logs**.
- Proxy: Salesforce requests from the extension go through the proxy set in VS Code's `http.proxy` setting again, and skip the hosts in `http.noProxy`. Since jsforce 3.10.17 they had ignored both, because jsforce sends them with its own `fetch`, which VS Code's proxy support never sees. The extension and the `sf electivus` plugin now also skip the hosts in `NO_PROXY` when `HTTPS_PROXY` or `HTTP_PROXY` sets the proxy. Each protocol keeps its own proxy, so a valid `HTTPS_PROXY` still carries https requests when `HTTP_PROXY` is not a full URL. When the proxy for a protocol is not an `http://`, `https://`, `socks://` or `socks5://` URL with a host and no port 0, such as `proxy.company.com:8080`, Salesforce requests over that protocol fail with an error that names `http.proxy` or the variable, without the URL. They are never sent direct, and the `sf electivus` plugin no longer crashes on such a value. System proxy settings and PAC files still do not apply; the README's Troubleshooting section lists the proxy sources that do.

### Maintenance

- Security: update `glob` to 14.0.7 through an override, which closes GHSA-3g3m-2fjr-6pw4, GHSA-qxr8-q827-836c and GHSA-c6wh-w8c3-cv3g. Only the test and coverage tools (Jest, Mocha and c8) use glob. The extension and the `sf` plugin do not ship it.
- Security: update `cross-spawn` to 7.1.2 and `websocket-driver` to 0.8.3, which the extension bundles to start `sf` and for the Tail streaming connection, and `ws` to 8.23.1 and `cross-spawn` 6 to 6.0.10, which the extension does not bundle. These close the advisories `pnpm audit --prod` listed for the three packages. On Windows, `cross-spawn` now starts a `.cmd` program such as `sf.cmd` by its full path, with its arguments inside double quotes.
- Scratch pool: CI prewarm rechecks slot health before acquiring its maintenance lease, so it does not replace a scratch org just recreated by another run or count that slot against `--limit` (#1538).
- Salesforce CLI plugin: moves to `@salesforce/sf-plugins-core` 13 and `@oclif/core` 5, the `@oclif/core` major that `sf` 2.157.8 and later already run, and drops both Dependabot ignores that held the pair back. No supported `sf` host runs `@oclif/core` 4 any more.
- Build: the webview CSS no longer passes through PostCSS. Tailwind 4 already adds the vendor prefixes, so `postcss.config.cjs`, `postcss` and `autoprefixer` are gone, and the built CSS is byte-identical.
- Development: `pnpm run watch:webview` keeps rebuilding the CSS after the first build, and starts both watchers on Windows too.
- Development: CI, the devcontainer, the proxy lab and the local test runner install Salesforce CLI 2.159.7, so the real-org E2E runs use a release at or above the 2.157.8 that the README asks for in orgs that rotate refresh tokens. They used 2.150.6, and the devcontainer 2.136.8. A repository test fails when any of them pins another release (#1464).
- TypeScript: the configs drop `baseUrl`, Node10 module resolution and `ignoreDeprecations`, which TypeScript 7 rejects.
- TypeScript: `pnpm run check-types:all` and the packages' `check-types` scripts run the TypeScript 7 compiler from the `typescript7` alias, about 3.5 to 4.5 times faster on a 15-core M5 Pro: a median of 2.0 s instead of 7.3 s cold and 9.1 s warm. TypeScript 7 drops the 6.0 compiler API, so `typescript` stays on 6.0.3 for ts-jest, typescript-eslint, the l10n script, the editor and the package builds, and Dependabot still holds it below 7 (#1406).
- Tests: local extension coverage measures the extension, core and protocol sources again. Since the monorepo move it had reported no file.
- Lint: `@typescript-eslint/no-base-to-string` applies to every TypeScript file, not only to the `src` folders. ESLint reads the types from the projects `scripts/check-types.mjs` lists. The 79 places in the E2E helpers, their tests and the core tests that wrote a value of unknown type with `String()` now read it through a helper that never writes `[object Object]` (#1604).
- Formatting: `pnpm run compile` fails on a file that differs from Prettier's output (`pnpm run format:check`), and the 85 files that differed are formatted. `pnpm run format` and the check run Prettier over the files Git tracks or would add, so they leave a nested worktree alone. `pnpm-lock.yaml` is in `.prettierignore` (#1603).
- E2E: `ALV_E2E_VSCODE_ENV`, a JSON object of variables for the VS Code process alone, lets the proxy lab start VS Code with the proxy only in its settings.
- E2E: `node scripts/run-e2e-proxy-lab.js --help` (or `-h`, or `pnpm run test:e2e:proxy-lab -- --help`) prints the proxy lab's options and environment variables. It used to start the Docker Compose build and run `--help` as the command. A flag the lab does not know, where the command should start, now fails with the usage before Docker starts (#1629).
- Salesforce CLI plugin: the bundled core declares `@jsforce/jsforce-node` `^3.12.0`, the floor `@salesforce/core` 9.5.0 declares, so a shared sf data directory that already holds jsforce 3.10 or 3.11 no longer gives `@salesforce/core` a second jsforce copy that skips the proxy dispatcher (#1499). A repository test fails when the core floor falls below it.
- Salesforce CLI plugin: the staged npm package declares the runtime dependencies of the bundled core, because npm installs none of a bundled package's dependencies, and staging fails when the plugin and the core ask for different ranges of one package.
- E2E: the helpers import `_electron` from `@playwright/test`, so the direct `playwright` dependency and its paired Dependabot group are gone. A `playwright_shuffle` dispatch input, or `PLAYWRIGHT_SHUFFLE` locally, runs the real-org suites in a shuffled order that a seed can replay.
- Webview: `LabeledSelect` passes an empty value straight to Radix Select, which accepts it since 2.3.1, instead of mapping it to a placeholder sentinel.
- CI: workflows no longer cache the pnpm store, which saved no install time and pushed the caches that do save time out of the repository quota.
- CI: the Pre-release workflow creates the GitHub pre-release as a draft and publishes it in the last assembly step, so a failed assembly no longer leaves a tag behind. The rollback job now finds and deletes that draft. It used to log "does not exist" and leave the release in place. A draft that another commit left under the same tag fails the assembly, and the rollback deletes it, instead of being published with that commit's VSIX files. If the release was already published, the release tag ruleset blocks the tag delete, and the job fails with the command that a repository admin runs.
- Dependabot: the npm open pull request limit goes from 10 to 25, so routine updates no longer stall behind open pull requests.
- Remove the uncalled `l10n:xlf` script and `@vscode/l10n-dev`.
- CI: workflow hardening from a zizmor audit. Only the two E2E jobs that log in to Azure can request an OIDC token, checkouts no longer persist the job token, `run` scripts read expressions from `env`, and the release workflows opt out of setup-node caching. `scripts/repo-security.test.js` enforces each rule.
- Tests: the shifted-clock preload moves every wall clock that `@salesforce/core` compares with file times: BigInt `stat` results and `performance.timeOrigin`, as well as `Date` and number `stat` results.
- Core: `@alv/core` no longer depends on `@salesforce/core`, so the extension bundle no longer includes it. ESLint rejects imports of it in the core and extension sources. The unused CLI auth module `host/salesforce/cli.ts`, which also cached access tokens on disk, is gone with its tests. So is the core test of back-to-back `AuthInfo.save` writes from #1442 and #1450, because no core or extension code saves auth any more.
- Dependencies: the webview takes Radix Popover 1.3.1, Radix Select 2.4.1, Radix Switch 1.4.1, lucide-react 1.77.0 and react-window 2.5.3. The build and test tools move to eslint 10.15.0, typescript-eslint 8.72.2 with its parser on 8.73.0, Tailwind 4.3.5, Playwright 1.65.1, ts-jest 29.4.15, tsx 4.23.15, oclif 6.0.15, skills 1.9.0, shell-quote 1.12.0 and `@types/node` 24.19.2.
- Tests: the VS Code unit tests run their DOM on jsdom 31.0.1 instead of 30.1.1.
- Dependencies: `pnpm-workspace.yaml` keeps one override, `test-exclude@7>glob`, with a comment that says why it exists and when to remove it. It replaces an override that forced every `glob` to exactly 13.0.6. The other nine overrides matched no package, or held a version that the dependents' own ranges already give. The lockfile moves `diff` to 9.0.0, which mocha 12 asks for, and `@nevware21/ts-utils` to 0.16.0. The extension bundle is byte-identical. Two repo-security tests fail when an override matches no locked package or has no comment above it.

## [SF Plugin 0.6.0](https://github.com/Electivus/Apex-Log-Viewer/compare/sf-plugin-v0.5.0...sf-plugin-v0.6.0) (2026-12-05)

Stable release of `@electivus/plugin-electivus` on the npm `latest` dist-tag, with all changes since 0.5.0. It removes `sf electivus custom-log capture`. Read Breaking Changes before you update. Install or update with `sf plugins install @electivus/plugin-electivus@latest`. `next` stays on 0.5.0-next.2.

### Breaking Changes

- `sf electivus custom-log capture` is removed, and `custom-log` no longer reads platform events. Every event delivered to a subscriber counts against the org's daily event delivery allocation, which the org shares with its integrations, so a log reader that subscribes can leave them without deliveries. A script that calls `custom-log capture` now fails, because `sf` no longer has the command. The `nebula-events` and `nebula-events-managed` sources are removed too, with the local event store and its capture lease. `custom-log sources`, `list`, `get` and `entry` read `Log__c` and `LogEntry__c` records and project record sources as before. A project source with an `event` key, or `eventRetentionDays` in `plugins.electivus.customLogs`, does not fail. `sources` reports an `unknownKey` warning for the key, skips a source that has `event` and no `entry`, and loads the other sources. An event store that an earlier release wrote under `apexlogs/orgs/<safe-org>/events/` stays on disk and is no longer read. Delete that folder when you no longer need it. To keep reading Nebula Logger's logs, let Nebula save them as records and use the `nebula` source. The bundled Agent Skills no longer capture events.

### Fixes

- `tooling get --path` accepts a path relative to the Tooling API, such as `sobjects/ApexLog/<id>`, as its help says. It used to fail with `TypeError: Failed to parse URL` and exit 10. Paths that start with `/`, such as `/tooling/...` and `/services/data/vXX.X/...`, and absolute URLs on the org's instance work as before.
- Renewing a session that Salesforce rejected no longer loses the new tokens. The plugin now requires `@salesforce/core` 9.5.0 or newer. Releases before 9.4.1 could keep the expired access token and the refresh token that the renewal had just replaced. In orgs whose connected app rotates refresh tokens, the command then failed with `invalid_grant` and the org needed a new login. In other orgs the command renewed again and again without end (#1463).
- `custom-log list --since` and `--until` refuse a date its month does not have, such as `2026-02-30`, with `INVALID_ARGUMENT`. They used to read it as a day of the next month, here `2026-03-02`, and list another window.
- Proxy: when the `http://` or `https://` proxy that `HTTPS_PROXY` or `HTTP_PROXY` names for https requests refuses the connection or cannot be connected to, Salesforce requests fail at once with an error that names that variable, without the URL (#1438). The plugin used to retry until `HTTP_TIMEOUT` and then report `Request was aborted due to timeout of 30 minutes`. A SOCKS proxy that cannot be reached still shows the earlier error.
- Proxy: the plugin skips the hosts in `NO_PROXY` when `HTTPS_PROXY` or `HTTP_PROXY` sets the proxy. Each protocol keeps its own proxy, so a valid `HTTPS_PROXY` still carries https requests when `HTTP_PROXY` is not a full URL. When the proxy for a protocol is not an `http://`, `https://`, `socks://` or `socks5://` URL with a host and no port 0, such as `proxy.company.com:8080`, Salesforce requests over that protocol fail with an error that names the variable, without the URL. They are never sent direct, and the plugin no longer crashes on such a value.

### Maintenance

- Move to `@salesforce/sf-plugins-core` 13 and `@oclif/core` 5, the `@oclif/core` major that `sf` 2.157.8 and later already run. No supported `sf` host runs `@oclif/core` 4 any more. The standalone plugin continues to require Node.js 22.19 or later.
- The bundled core declares `@jsforce/jsforce-node` `^3.12.0`, the floor `@salesforce/core` 9.5.0 declares, so a shared sf data directory that already holds jsforce 3.10 or 3.11 no longer gives `@salesforce/core` a second jsforce copy that skips the proxy dispatcher (#1499).
- The npm package declares the runtime dependencies of the bundled core, because npm installs none of a bundled package's dependencies.

## [0.56.1](https://github.com/Electivus/Apex-Log-Viewer/compare/v0.56.0...v0.56.1) (2026-11-12)

Stable patch release. The Marketplace listing and README now say what this extension adds to Salesforce's own Apex log extension and where its views live, and the bundled `fast-uri` update fixes a security alert. The extension behaves as in 0.56.0.

### Docs

- Marketplace listing: the description, 22 keywords and the `Debuggers` category now use the words Salesforce developers search for, such as `salesforce debug log`, `trace flag`, `sfdx`, `sf cli`, `nebula logger` and `log analyzer`.
- README: the opening says what this extension adds to Salesforce's own Salesforce Apex Log extension, and a new section says where the Apex Logs, Apex Tail and Custom Logs tabs live in the bottom panel, which command opens them, and the three steps to a first log.

### Maintenance

- E2E: the Ubuntu proxy-lab lane spends less time on setup. It builds the proxy and runner images in one parallel `docker compose build` before it starts the runner, and the proxy health check polls every second instead of every 5 seconds. `pnpm run test:e2e` now builds only what the extension suite loads, the extension host and webviews (`pnpm run build:vscode`), not the Salesforce CLI plugin.
- Telemetry: `pnpm run telemetry:report` opens with an adoption section that counts devices, not events. It shows how many devices activated the extension, how many of them in a Salesforce project, and how many did something beyond activation, loaded logs, came back on a second day or stayed dormant, plus devices per week and engaged devices by country. `--exclude-devices` leaves the maintainer's machines out, and `--min-version` counts only events from one extension version on, to measure a release. `docs/AZURE-MONITOR.md` defines each stage.
- Add `scripts/marketplace-search-rank.mjs`, which prints this extension's Marketplace search rank for each search term in the order VS Code shows, so a listing change can be measured after it ships. Run it with `node scripts/marketplace-search-rank.mjs "salesforce debug log"`.
- Security: update `fast-uri` to 3.1.9, which the extension bundles through the `ajv` schema validator of `@salesforce/core`, and `brace-expansion` to 1.1.21, 2.1.7 and 5.0.12. Remove the three exact `brace-expansion` overrides, which had kept the lockfile on vulnerable versions.

## [0.56.0](https://github.com/Electivus/Apex-Log-Viewer/compare/v0.54.0...v0.56.0) (2026-11-09)

Stable extension release with all changes since 0.54.0, including those shipped in the 0.55.x pre-releases. Custom Logs remains experimental and off by default until `electivus.apexLogViewer.customLogs.enabled` is turned on. The Salesforce CLI plugin has its own stable release, 0.5.0, below.

### Maintenance

- Logs and Tail: share a rebindable Webview Session for mount/readiness, visibility, snapshot replay, retries, generation safety and disposal, instead of duplicating those mechanics in each provider.
- E2E: a scratch org owned by another identity no longer fails real-org tests. A Pool Lease skips a slot whose scratch org it cannot delete and takes the next one, and only CI creates a slot's scratch org: a local session reuses healthy slots and refuses to recreate one.
- E2E: Slot Recovery no longer stops at a slot whose scratch org it cannot delete. It warms the other slots, then fails with an error that names each denied slot. `scratch-pool:prewarm` now refuses to run outside CI, because a local identity would own the scratch orgs it creates.
- CI: a new `Codex review` commit status reports whether Codex reviewed a pull request's current head and found nothing, so a ruleset can make auto-merge wait for it. Dependabot pull requests are exempt because Codex does not review them. `docs/CI.md` explains the states and the override.
- Docs: the README and walkthrough screenshots show the redesigned panels. `pnpm run docs:screenshots` writes to the extension's `media/docs` folder again and captures Custom Logs too. Two GIFs that no page used are gone, which removes 8.9 MB from the packaged extension.
- Refresh JSforce to 3.13.1 and Faye to 1.4.3. Faye 1.4.2 and later keep pending requests in a `Map`, which hid them from the Custom Logs capture's stop, so a stopped capture whose connection had dropped kept retrying for seconds; the stop now cancels those retries under both Faye shapes. Faye 1.4.2 itself is skipped because it raises unhandled rejections when a transport fails to connect.
- CI: `pnpm run check-types` and `pnpm run compile` now type-check the webview tests and the core and Salesforce CLI plugin tests, so a type error there fails the build before a test run. Fixes the type errors these gates found, including the Tail panel's debug-level selection, which read a field TypeScript could not narrow.
- E2E: the Debug Flags spec now proves that the Tail toolbar button opens Apex Debug Flags. `openDebugFlagsFromTail` closes the editor that the Logs step left open, then clicks without `force`, with Enter and DOM-click fallbacks. Before, the open editor satisfied the wait, so the spec passed even when the click never reached the extension.
- Telemetry: the Debug Flags `debugFlags.apply` and `debugFlags.remove` events now carry `logType` (`DEVELOPER_LOG` or `USER_DEBUG`), so usage shows how often people move away from the `DEVELOPER_LOG` default. `telemetry.json` and `docs/TELEMETRY.md` declare the new property.
- Telemetry: opening a log and starting Apex Replay from the Logs panel now send `log.open` and `logs.replay` with `view` set to `logs`, and Tail's Start button sends the new `tail.start`, each with a coarse `outcome` and `durationMs`, plus an error `code` for `tail.start`. Before, those actions could only be estimated from other events. Tail's `logs.replay` no longer reports `ok` when the user cancels or the Apex Replay Debugger is unavailable; it reports `cancel` and `unavailable`, and also `cancel` when the request aborts, which used to send nothing. None carries a log id, user, or org value. `telemetry.json` and `docs/TELEMETRY.md` declare them.
- E2E: when the extension host of a VS Code launch does not start within 60 seconds, the harness closes VS Code and launches it once more with a fresh user-data-dir, and prints `[e2e] extension host did not start; relaunching VS Code`. Before, the window showed "Extension host did not start in 10 seconds" and the test spent two 3-minute webview waits before failing, mostly on the Windows lane.
- E2E: `pnpm run test:e2e -- <spec>` and `pnpm run test:e2e:cli -- <spec>` run only that spec again; the runners drop the `--` that pnpm forwards, which made Playwright ignore the filter and run the whole suite.
- E2E: keep VS Code hidden during Playwright runs by default. Linux runs use Xvfb even when a `DISPLAY` exists, and macOS and Windows make the native window transparent and click-through. Set `ALV_E2E_SHOW_VSCODE=1` to watch a run.
- E2E: the Tail start spec waits for the palette to close, the panel to finish maximizing and the workbench to draw again before it clicks Start, through the new `waitForWebviewClickTarget` helper. A click sent right after `View: Toggle Maximized Panel` often never reached the webview, so Tail did not start and the spec failed in about half of the runs.
- E2E/verify: the command palette helpers now run only the row labelled exactly as asked, and fail with the listed rows otherwise. VS Code's palette matches words and lists similar commands, so `Electivus Apex Logs: Refresh Logs` ran `Refresh Custom Logs` in a fresh profile and `View: Close Editor` ran `View: Close All Editor Groups`. `openView` keeps the picker's `view ` prefix, and `executeCommandId`, which relied on a `Developer: Execute Command...` entry VS Code does not have and ran `Clear Command History`, is removed.
- Verify skill: `verify.mjs start --locale pt-br` runs VS Code and the extension in another display language. The harness installs Microsoft's language pack for it and opens the fresh profile once so VS Code registers the pack, so translated panels and notices can be checked in the product. E2E code can pass the same `locale` to `launchVsCode`.
- Verify skill/E2E: `verify.mjs sf` sees `-oX` and `-o=X` as a target org and names its evidence file after the command words only, so a flag value such as `--workspace-root /path` no longer breaks the write. `verify.mjs doctor` lowercases and validates `SF_SCRATCH_STRATEGY` as the E2E harness does. `verify.mjs` no longer sets the unused `ALV_NODE_BIN_PATH`, and `createTempWorkspace` drops its ignored `sfCli` option.
- Custom Logs: say a platform event is kept for at least 72 hours, in the panel's first-use note and catching-up text and in the docs, because Salesforce may purge later and a `-2` replay can cost more than the docs said; warn against a `-2` replay of `ALV_Test_Backlog__e`.
- Custom Logs: remove the `Captured elsewhere` strip state, which the panel could never reach because it always follows; `capturedElsewhere` stays a CLI drain outcome.
- Discontinue the IntelliJ product initiative and remove its plugin, build tooling, CI/E2E lanes, and release workflow; retain useful TypeScript core regression coverage.
- Refresh JSforce, oclif 4, YAML, CSS and TypeScript tooling; align the YAML override with its runtime update.
- Refresh Salesforce, React, test, packaging, and CI dependencies; keep Playwright packages aligned and validate Agent Skill distribution against the exact installed CLI release.
- Reduce Dependabot churn with coordinated dependency families, bounded weekly batches, and separate security updates; defer incompatible TypeScript 7 and oclif runtime 5 updates.
- Security: the dependency source check reads `pnpm-lock.yaml` as YAML instead of line by line, so a URL in a package's deprecation message, such as the one npm now shows for `@smithy/core@3.29.1`, no longer fails it; every other key and value is still checked, and YAML that pnpm does not write fails the check.
- Refresh React, React Window, Radix Slot, Mocha, Prettier, typescript-eslint, undici, Playwright and pinned CI action dependencies; group `react` with `react-dom` in Dependabot so they update together.
- CI/Pre-release: run the pre-release workflow only on manual dispatch; scheduled nightly runs waited on the Marketplace approval and cancelled each other.

### Breaking Changes

- Debug Flags and Tail default to `DEVELOPER_LOG` trace flags instead of `USER_DEBUG`. Create `USER_DEBUG` flags explicitly in Apex Debug Flags or with the CLI's `--log-type USER_DEBUG`. An active `DEVELOPER_LOG` flag takes precedence when both types exist.
- Dev Hub: require JWT for CI real-org validation, the proxy lab and pool commands; load durable private operator inputs with `devhub-local.js` and recover lost material through an audited plan for the same identity.

### Features

- Logs, Tail, Debug Flags and Custom Logs: the org picker is a searchable list. It shows the alias with the username beside it, takes arrow keys, Enter and Escape, and shows a search box once there are more than five orgs. The trigger no longer holds a fixed 220 px, so it fits a one-row toolbar. Webviews now declare the VS Code display language on `<html lang>`.
- Logs: an `Apex Logs: <org>` item in the status bar shows in a Salesforce project and reveals the Logs panel on click, and a `Get started with Apex Logs` walkthrough in VS Code's Get Started page covers opening the panel, choosing an org, turning on debug flags and reading an error. The item reads the org the panel already knows, so it starts no `sf` command at activation.
- Debug Flags/CLI: trace flags now default to the `DEVELOPER_LOG` log type, which Apex checkpoints (heap dumps) need, instead of `USER_DEBUG`. The Apex Debug Flags panel adds a `Log type` select to read, apply and remove `USER_DEBUG` flags, Tail starts with a `DEVELOPER_LOG` flag, and `sf electivus trace-flag status`, `apply` and `remove` take `--log-type DEVELOPER_LOG|USER_DEBUG` and report the `logType` in `--json`. The two types are separate records, so changing one leaves the other alone. When a user has both active, Salesforce writes one log at the `DEVELOPER_LOG` debug level. The panel's status and `trace-flag status` now also read the other type's flags (`otherLogType` in `--json`) and say when an active `DEVELOPER_LOG` flag overrides the `USER_DEBUG` level, or when a target has no `DEVELOPER_LOG` flag but an active `USER_DEBUG` one, with a button in the panel to switch to it. `trace-flag remove --help` explains that removal deletes every flag of the chosen type, expired ones included, and that the Developer Console's `DEVELOPER_LOG` flag is the same record. Salesforce keeps `DEVELOPER_LOG` logs for 24 hours and `USER_DEBUG` logs for 7 days.
- Custom Logs: add an experimental Custom Logs panel next to Logs and Tail, off by default until `electivus.apexLogViewer.customLogs.enabled` is turned on, that reads the application logs a logging framework stores in Salesforce records. Nebula Logger, unlocked or managed, needs no configuration, and other objects map in `sfdx-project.json` under `plugins.electivus.customLogs`. The panel lists entries, newest first: for Nebula Logger one row per `LogEntry__c` with its message, origin, and the name and columns of its `Log__c` (`Log`, `Log: Status`), while the logger's own system messages stay hidden until **Show logger system messages** in Filters. One search box narrows the loaded rows by any word in them, their log's name and columns and their JSON paths and values included, and a Filters menu sets the level, user and time that run in Salesforce. JSON payload keys become columns, which the list and the transaction viewer of a source share. Opening an entry opens its transaction with that entry selected and in view, even when it is a system message, hidden by the viewer's filters, or past the first page. Each transaction opens with its entries, long fields and the linked Apex debug log. See `docs/CUSTOM_LOGS.md`.
- Tail: the toolbar is one compact row without a card, like Custom Logs, and the list takes the rest of the panel, so the panel no longer scrolls. `Start` is the primary button and `Stop` the destructive one, `Open Log` and `Replay Debugger` are icon buttons that keep their names, and the search box has no duplicate label. The selected row now reads in High Contrast, and default and secondary buttons draw VS Code's button border there, so `Start` no longer vanishes into the background.
- Custom Logs: read application logs that exist only as Salesforce platform events, such as Nebula Logger's `LogEntryEvent__e`, behind the same experimental setting. A project source maps an `event` object, and the built-in `nebula-events` and `nebula-events-managed` sources cover Nebula Logger. An event source is never chosen implicitly, because every captured event counts against the org's daily delivery allocation. A record mapping of a platform event now reports `notQueryable` and says to map it under `event`, and an `event` mapping of a record object reports `notAnEvent`.
- Custom Logs: keep the events a capture receives in a local event store under `apexlogs/orgs/<safe-org>/events/<object>/`, so history outlives the 72 hours that Salesforce retains, works offline, and is searchable with `rg --no-ignore -g '*.ndjson'`. The store keeps each whole delivered event, shows a mapped field that the capturing user's describe omits as `hidden`, keeps 30 days by default (`eventRetentionDays`, 1 to 365), and records an interval that may be missing as a gap. Events lost while nothing captured are not recovered.
- Log Viewer: a log that failed opens with a banner that says why, with the real message such as `System.MathException: Divide by 0`, its line and a `Go to error` button. The header names the log by its entry point, user, duration and start time, the filter chips show their counts, and the diagnostics card shows the exception message instead of a bare label. Entry badges keep their text in the theme foreground, so they read in Dark, Light and High Contrast themes; `FATAL_ERROR` measured 1.11:1 in Light Modern before. The message column now starts at one position in every row.
- Custom Logs: capture platform events from the panel while an event source is open. The panel resumes from the stored position by itself, asks once on first use whether to load the retained events or only new ones and shows the daily allocation and the run's budget, shows whether the capture is catching up, live, reconnecting, stopped, or standing by for another VS Code window or `sf` command, and lists each gap. Hiding the panel keeps capturing, and closing it stops.
- Custom Logs: show a running capture in the status bar, also while the panel or its editor tab is hidden, with its source and state (connecting, catching up, live, reconnecting, standby). Clicking it offers to show the panel or stop the capture, and Stop ends it in the view and the editor tab. It disappears when the capture stops and when `electivus.apexLogViewer.customLogs.enabled` is off.
- Debug Flags: the editor drops its title and org cards and uses two columns from about 900 px wide, with the target on the left and its configuration on the right. The org's authenticated user is the first row, with a `You` badge, even in an org with more than 50 users, and the special targets sit under the list. Status is plain, the long log type help is behind `About log types`, and `Apply debug flag` (the primary button), `Remove debug flag` and `Clear logs` stay in a bar pinned to the bottom of the right column. With nothing selected, Apply is disabled and says why. The page has one scroll area, and the notice and error show under the org row instead of below the Debug Level Manager.
- Custom Logs: read each item of a JSON array in a platform event as its own entry with `payload.entries`, and take roles from payload paths with `{ "path": "..." }`. `--min-level`, `--user`, `get --transaction-id`, transaction grouping and the Apex debug log link then work for each entry. The first entry keeps the id of the event, and later entries add `-<ordinal>` (4 base36 digits) to it. A mapping that does not use the new syntax behaves as before. See `docs/CUSTOM_LOGS.md`.
- Agent Skill: teach `apex-log-viewer-cli` the `custom-log` commands, and let `apex-debug-investigate` start from a logging framework's records and follow the linked Apex debug log into the local corpus.
- Logs: rebuild the panel list to fit a short panel. The toolbar is one row (org, search, `Errors only`, a `Filters` popover for User, Operation and Status, then `Refresh`, `Debug Flags` and icon buttons for Download all, Clear logs and Columns), with errors and progress in a thin strip under it. Rows are one 28 px line, `Operation` keeps its last path segment visible, `Match` shows only while you search, and `Open` and `Replay` stay pinned at the right edge. A click on a row opens the log, search and filters keep working during a refresh, and the list is the panel's only scroll area.
- Agent Skill: teach `apex-log-viewer-cli` to capture platform event logs and search the event store with `rg`, and let `apex-debug-investigate` capture event-only logs before it searches.
- Dev Hub: add explicit certificate rotation with private recovery copies, fresh JWT verification, ordered Actions and Dependabot Secret replacement, and resumable forward/rollback recovery across partial deliveries without changing runtime grants.
- Agent Skill: publish the vendor-neutral source from `skills/apex-log-viewer-cli`, add runtime capability checks and standard update guidance, pin `skills@1.5.21`, and validate project installation for Claude Code, Codex, GitHub Copilot, and Devin.
- Diagnostics: measure how long Logs, Tail, Log Viewer, and Debug Flags actions wait in the VS Code extension host before they start; slow waits (250 ms or more) appear in the Output channel, and a five-minute `host.responsiveness` telemetry summary adds extension host event-loop lag.
- Debug Flags: add a `Maximum Trace` debug level preset that sets each category to the highest level Salesforce logs for it (Validation `INFO`; System and NBA `FINE`; Workflow, Callout, Visualforce and Data Access `FINER`; the rest `FINEST`), and preselect it in the Debug Level Manager. The manager now shows the selected preset's description, including its large-log warning.
- Custom Logs/CLI: `sf electivus custom-log list --entries` lists the entry records of a source with a transaction header, such as Nebula Logger's `LogEntry__c`, newest first. Each row carries its transaction in `log`, and `logColumns` names the transaction's columns. `--min-level` then filters each entry's own level, and `--user` the user the rows show. Pass `log.id` to `get --log-id`. The default `list` still returns one row per transaction. List rows of entries and events now carry `origin`, and `system: true` for the logger's own bookkeeping, and `sources --json` reports `entryCapabilities`.

### Fixes

- Custom Logs: time filters on epoch-millisecond fields use decimal SOQL literals, avoiding out-of-range integer errors.
- Custom Logs: adding or removing a JSON column updates the open lists and transaction viewers for the same source without Refresh.
- Logs and Custom Logs: keep rows aligned with their headers when keyboard focus scrolls an offscreen header button into view, including `+ Field` in the Custom Logs list and transaction viewer.
- Log Viewer: one click on `Go to error`, on a diagnostic or on `Previous match` now brings the entry into view in a long log. Before, the rows above it grew after the jump and pushed it out, so a second click was needed. `Next match` and `Previous match` now jump at once instead of animating.
- Logs panel search: the Match column shows `|` instead of `&#124;`, as the Log Viewer does, and a search with `|` finds text that the log holds as `&#124;`. A search with `&#124;` still works. The `Execute Anonymous:` source stays as written
- Log Viewer and Tail: debug messages and other log text show `|` instead of `&#124;`, the form Salesforce writes to the log. Both still find a line by either form, and `View Raw` keeps the log as Salesforce wrote it. Text that a developer wrote as `&#124;` also shows as `|`, because the log cannot tell the two apart
- Logs and Tail: the unchecked switch now shows its outline and thumb. An `Execute Anonymous:` source line that contains `|` is no longer read as an error event. The open-in-editor title actions show their icon. The panels are named Apex Logs, Apex Tail and Custom Logs, and the delete confirmation names the org it will empty.
- Logs, Tail and Custom Logs: a reload no longer takes the focus from the Command Palette, an editor or a terminal. The loading overlay took the focus each time it appeared, even from a hidden panel, which closed an open palette and sent the next keystrokes to the webview. The overlay now takes the focus only when its webview already holds it, or on the first load of a webview, so that keys keep reaching VS Code after a first open.
- Refresh Logs, Tail Logs, Refresh Custom Logs and the capture status item's Show Custom Logs no longer open the `View: Open View` picker. They reveal the panel, and the picker no longer takes the keys of the next command.
- Refresh Logs and Refresh Custom Logs reveal their panel and leave the keyboard focus where it is. A key press right after the command no longer disappears while the panel loads for the first time, and refreshing a loaded panel leaves the keyboard in the editor or terminal. To reach the panel from the keyboard, use the view's Focus command, `View: Focus into Panel` or F6. Tail Logs and Show Custom Logs still move the focus to the panel, because they ask to go there, so a key press in the first moments of a first open can still be lost.
- Tail: the `Debug level` select now remembers one level per org. A level you pick on one org stays after you switch to another org and back, and it no longer carries over to another org that has the same level. Before, the next Start could move your newest `DEVELOPER_LOG` trace flag to a level you did not pick for that org. The single level saved by an earlier version is ignored because it has no org, so each org opens once on its active level.
- Tail: with `Color` on, a line that is not a log event now shows all its text. Before, the text up to the first `|` disappeared, so the `=== ApexLog` header lost its log id and an `Execute Anonymous:` source line lost its start.
- Custom Logs: turning `electivus.apexLogViewer.customLogs.enabled` off now also closes the long-field tabs opened from a transaction viewer, in every editor group, and leaves other editors open. These tabs kept showing org data after the setting was off.
- Custom Logs: turning `electivus.apexLogViewer.customLogs.enabled` off now also closes a transaction viewer or Custom Logs editor tab that stayed open through an extension host restart. These tabs kept showing org data after the setting was off.
- Log Viewer: show the log entries in an editor narrower than 1024 px. There the viewer stacks the entries above the Diagnostics panel, and the entries row shrank to about 13 px, so no entry was visible; it now keeps at least 18rem and the view scrolls to the Diagnostics panel below.
- Custom Logs: an event that a capture stored just before another process took its lease now shows in that capture. The process that took over receives the event again and stores nothing, so until now neither process showed it, although `custom-log list` did.
- Tail/Debug Flags: Tail, and the Apex Debug Flags editor opened from it, now start on the workspace's `target-org` when they open before the Logs panel. They used the `target-org` of the extension host's working directory or the global one, so Start and Apply could write a trace flag to another org ([#1224](https://github.com/Electivus/Apex-Log-Viewer/issues/1224)).
- Tail: when Start cannot write the user's trace flag, the Output log now says why (`Tail: ensure TraceFlag failed (continuing) -> <reason>`) instead of `TraceFlag updated or already matching`. The `Debug level` select no longer opens on the level of an expired trace flag, and the `Tail Logs` command logs that it opens the Tail view, which is all it does. The unused `tailNewLog` message is removed.
- Tail: `Stop` now appears only after Salesforce acknowledges the log subscription, and Tail lists and shows any log written since Start. A log written right after Start was never shown ([#1225](https://github.com/Electivus/Apex-Log-Viewer/issues/1225)).
- Log Viewer: show the viewer in VS Code's display language, including Portuguese (Brazil); it was English only. The entry badge says `1 entry` instead of `1 entries`, a new search starts at its first match instead of the previous query's position, and the status bar says `Loading…` while the log loads and `Not loaded` after a failure instead of `Ready`.
- Logs and Custom Logs: the column headers scroll with the rows again. The table attached its scroll sync before the virtual list had an element, so the headers stayed put and sat over the wrong columns. Both tables now also reserve the scrollbar's width in the header, so a vertical scrollbar no longer shifts the columns after the flexible one left of their headers.
- Tail: wrap a line that has no spaces, such as the log's category header (`APEX_CODE,DEBUG;APEX_PROFILING,ERROR;...`), instead of cutting it off at the panel's right edge.
- Custom Logs: keep the stored position's `lastEvent` at the newest event after a replay that ends in events the store already holds. In a store with no open gap, the next gap could name an older time, and a retention gap could open early.
- Debug Flags: keep the expiry date and time on one line in the notes about the other log type's flag, in English and Portuguese, instead of splitting it as `Nov 4, 2026,` / `10:34 AM` in a narrow panel.
- Logs: `Clear filters` is enabled when only search text is set, since it clears the search too; it stayed disabled until another filter was set. The `Starting Apex Replay Debugger…` notification and the column resize handles' names now follow VS Code's display language.
- Custom Logs: show a possible gap on the capture strip as soon as capture records it. A gap from a rejected position, an unreadable delivery, a start past the 72-hour retention, or another org now shows at once. Before, it stayed off the strip until a later event was stored, so a replay of events the store already held left the strip on `Live` with no warning.
- Tail: `Auto-scroll` now keeps the newest line in view. The first batch after Start no longer leaves the list at the top, and a later batch no longer stops short of the end when rows wrap. Scrolling up pauses `Auto-scroll` as documented, even right after the first batch, and scrolling back to the end resumes it.
- Logs: `Download all logs` now counts `Processed n/N logs…` and fills its progress bar as each log is saved; it showed only `Syncing logs…` until the whole download ended. A download cancelled midway says how many logs it processed. Core's `log.sync` takes an `onProgress` callback for this.
- pt-BR: translate the extension's notifications, confirmations and progress messages that still showed in English in a Portuguese VS Code, including the Debug Flags notices, log cleanup, bulk download, Open in Apex Log Viewer and diagnostics messages. A script test now fails when a `localize` message has no pt-BR translation or the committed l10n bundles are stale.
- Custom Logs: stop two VS Code windows or `sf electivus custom-log capture` runs from both capturing one event object after a previous holder and a reclaimer of its `capture.lease` have both died. Every event delivered in that overlap counted twice against the org's daily allocation. The fix holds when every process on the workspace runs it.
- Debug Flags: when a user search no longer lists the selected user, the panel now drops that target, as the extension already did; before, it kept showing `User` and let Apply and Remove act on it with no status. The `Debug level` select has the test id `debug-flags-debug-level`, `sf electivus trace-flag apply --ttl-minutes` rejects values above 1440 instead of core silently cutting them to 1440, and four unused notice strings, one still naming `USER_DEBUG`, are removed.
- Windows: a Custom Logs capture no longer fails with `Cannot write …checkpoint.json: EPERM` when something else has the file open at the moment capture replaces it, such as the panel, the CLI or a standby capture reading the store, an indexer or an antivirus scan. Every file core replaces under `apexlogs/`, `sync-state.json` included, now retries that replace for up to about 1.6 s.
- Custom Logs: the transaction viewer now says `Could not reach the org to look up the Apex debug log for this request.` when that lookup fails, instead of `You cannot read debug logs in this org.`, which it now shows only when the user cannot query `ApexLog`. The panel lists `Configuration issues` above the list while another source is ready, so a broken mapping no longer fails silently, and the `customLogs.enabled` setting description names platform-event sources.
- Log viewer: an Apex log saved as `.log` now shows the `Open in Apex Log Viewer` CodeLens and editor title button. VS Code's built-in Log language claims `.log` files, so these logs opened in the Log mode where neither appeared. A file of another type whose first line is an Apex log header (`64.0 APEX_CODE,...`) now opens as ApexLog, whatever the header's API version.
- Log Viewer: keep the status bar fully visible; the entries table now ends above it at any editor size instead of overlapping it with its horizontal scrollbar.
- Startup: the Logs and Tail views and the extension's commands are registered before activation reads `sfdx-project.json` or cleans the cache, so a busy VS Code no longer shows empty views or "command not found" for seconds after startup. `sourceApiVersion` is still applied, as soon as the project is read. Telemetry: `extension.activate` adds `registrationMs`, the time until views and commands exist.
- Logs: hide logs that matched only the previous search text as soon as you change the search, instead of listing them until the new full-log search finishes.
- Salesforce: reuse one connection per org instead of rebuilding it for every action, so Logs and Debug Flags stop repeating the API-version request and the auth-file rewrite on each call (every call paid both on pt-BR or de-DE systems), and the calls within one `sf electivus` command share one connection; a session Salesforce rejects is rebuilt from the saved login and retried once.
- Custom Logs: a panel or `--follow` run on standby now shows a gap that the capturing process opens without storing an event, at its next 2-second check. Before, the gap stayed off the strip until that process stored another event. A run that takes the capture over also shows a gap the previous holder opened just before it stopped.
- Logs, search, sync and triage: locate a saved Apex log by probing its canonical day directory first and index the local store at most once per request, instead of walking every day directory for every log and re-reading already-saved bodies.

### Performance

- Logs: start the full-log search 300 ms after you stop typing instead of on every keystroke, so a typed word runs one search in the shared extension host instead of one per letter; clearing the search still applies immediately.
- Logs: remove expired cached log files at most once per hour for each workspace and org, shared by the sidebar and the editor panel, instead of scanning the whole local log store on every refresh.

### Tests

- Local E2E: run the Playwright and integration suites against a Dev Hub already authenticated in the Salesforce CLI by setting `SF_DEVHUB_ALIAS`; Playwright runs create the scratch org once and reuse it. JWT inputs, when set, still take precedence, and CI stays JWT-only.
- macOS: load opted-in local runtime settings and verified durable Dev Hub JWT automatically for `npm run test:e2e` and `npm run test:e2e:cli`, preserving isolated Salesforce CLI execution and native VS Code stable; reject ordinary CLI executables in place of the generated Node wrapper before authentication.
- Proxy lab: restore host ownership of every output the runner recreates (bundled sf plugin skills, copied extension metadata, compiled tests, coverage and the smoke VSIX) so host builds after a lab run no longer fail with `EACCES`, and keep the list aligned with the `clean` script.
- Arch Linux/WSL: load opted-in local settings and the verified durable Dev Hub JWT automatically for Playwright UI/CLI commands; add native Electron/Xvfb dependencies and a launcher that preserves the shell's selected Node 24 runtime (including fnm) without changing CI authentication.

- Dev Hub/test runner: reject inventories without completion proof or with contradictory counts before identity mutations; bound timeout cleanup to 30 seconds and report unconfirmed scratch cleanup without removing pending recovery credentials.

- CI/Dev Hub: require complete dedicated-identity JWT in every real-org gate and child environment, pin Salesforce CLI 2.150.6 with the isolated macOS Node runtime from `.nvmrc`, and expose opt-in integrated signup/export/import and pool lifecycle validation.

- Dev Hub: add resumable operator commands for minimum-access identity/ECA bootstrap, explicit certificate policy and isolated native scratch/pool permission proof. Permanent provisioning follows the approved storage/lifetime policy; integrated CI acceptance is tracked in #1078.
- Dev Hub: reject extra grants on the ECA preauthorization-only set and recover interrupted pre-login proofs without inferring cleanup after an uncertain remote write.
- Dev Hub: reject unrecognized runtime permission-set assignments before setup, proof or fallback while preserving the verified minimum-profile and owned ECA assignments.
- Dev Hub: revalidate the recognized runtime set's complete effective grants before readiness/proof, and keep Active scratch signups pending until their scratch is observable or an owned deletion is confirmed.
- Dev Hub: verify current ECA policies and the complete sole-user preauthorization inventory before each proof; reject unknown recovery phases before cleanup, proof reuse or credential revocation.
- Dev Hub: reject missing or unexpected pool maintenance health before declaring the dedicated-identity proof complete.

- Scratch Org Pool: authenticate maintenance and consumers through the shared Dev Hub JWT policy, preserve PlatformCLI scratch authorization, renew lease calls after expired sessions, and validate an isolated pool with an independent runner.
- Core: preserve the versioned behavioral contract corpus with real temporary workspaces and strict process/HTTP doubles for the TypeScript core shared by VS Code and the Salesforce CLI.

## [SF Plugin 0.5.0](https://github.com/Electivus/Apex-Log-Viewer/compare/sf-plugin-v0.4.0...sf-plugin-v0.5.0) (2026-11-09)

Stable release of `@electivus/plugin-electivus` on the npm `latest` dist-tag. It includes all changes since 0.4.0, including the 0.5.0-next.0, 0.5.0-next.1 and 0.5.0-next.2 pre-releases. Install or update with `sf plugins install @electivus/plugin-electivus@latest`. The previous pre-releases remain available, and `next` stays on 0.5.0-next.2.

### Behavior Changes

- Trace flags default to `DEVELOPER_LOG` instead of `USER_DEBUG`, because Apex checkpoints need them. `trace-flag status`, `apply` and `remove` take `--log-type DEVELOPER_LOG|USER_DEBUG` and report `logType`. Pass `--log-type USER_DEBUG` to keep the previous default. Status also reports `otherLogType` and whether an active `DEVELOPER_LOG` flag overrides the `USER_DEBUG` level. Removal deletes every flag of the chosen type, expired ones included.
- `trace-flag apply` and `remove` previews return `status: "success"` with `dryRun: true`, instead of `status: "dry-run"`. `apply --ttl-minutes` rejects values above 1440 instead of silently limiting them.
- `log sync` returns `checkpointAdvanced: true` only when the checkpoint moves to a newer log. A repeat sync without newer logs no longer reports an advance.
- `debug-level update` changes only the fields passed. Without `--yes`, `debug-level create` and `update` validate picklist values against the org, so a preview needs a reachable org. `create` requires `--developer-name` and defaults the language to `en_US`; `update` no longer requires `--developer-name` or `--language`.

### Features

- Add `sf electivus custom-log sources`, `list`, `get` and `entry` for application logs in Salesforce records, with JSON output, cursor paging, level, user and time filters, and selected payload fields. Nebula Logger, unlocked or managed, needs no configuration. Other sources map under `plugins.electivus.customLogs` in `sfdx-project.json`.
- `custom-log list --entries` lists the child entries of a transaction source, newest first. Each row includes its parent in `log`, and `logColumns` describes the parent's columns. Pass `log.id` to `get --log-id`. Without `--entries`, `list` still returns transactions. Entry and event rows include `origin` and mark logger bookkeeping with `system: true`; `sources --json` reports `entryCapabilities`.
- Add `custom-log capture` for platform-event sources, including `nebula-events` and `nebula-events-managed`. Events go to the shared local store under `apexlogs/orgs/<safe-org>/events/<object>/`, with one capture lease per event object, offline history, 30-day default retention and gap records. An event source must be chosen explicitly because each captured event counts against the org's daily delivery allocation.
- Capture resumes from the stored position and drains until the stream goes quiet, the delivery budget is reached or `--max-time` passes. The budget is about half the remaining daily allocation, or 5,000 deliveries when the allowance is unavailable, and can be exceeded by one response. `--follow` prints stored rows until Ctrl-C. Results include `allowance`, `holder` when another process captures, and next steps in `actions` on failure. Stored lists and entries work offline; a linked Apex log lookup still needs the org.
- `payload.entries` reads each item of a JSON array event payload as its own entry, with field roles mapped by `path`. Level and user filters, transaction grouping and Apex log links work per entry. The first entry keeps the event id; later entries append a four-digit base36 ordinal. `--payload-fields` accepts `[]` for every array index, and `payloadFields` groups array paths while row values retain their indexes.
- Ship the Custom Logs mapping reference and JSON Schema in the npm package. The bundled `apex-log-viewer-cli` and `apex-debug-investigate` skills cover record logs, event capture, entry listing, parent context and local corpus searches.

### Fixes

- `log status` without `--target-org` uses the same default org as `log sync`, preferring the project's `target-org` over the global one. An unsynced default reports `hasState: false`. Without a default and with several stored orgs, the command asks for a target instead of selecting one.
- `doctor` no longer creates `apexlogs/`, accepts `--workspace-root`, and checks the actual org list and cache layout. `log delete` documents that local copies remain; its unused `--workspace-root` flag is deprecated and hidden.
- Prevent two processes from taking the same capture lease after a dead holder and reclaimer. All processes sharing the workspace must run the fix. Events stored just before a lease transfer remain visible, and standby captures show gaps even when the holder stores no new event.
- Keep the stored `lastEvent` at the newest event after duplicate replays, and show gaps recorded before a capture takeover. Stopping a disconnected capture cancels pending Faye retries.
- On Windows, retry atomic file replacement under `apexlogs/` for up to about 1.6 seconds when another reader temporarily holds the destination, including capture checkpoints and sync state.
- Time filters on epoch-millisecond fields use decimal SOQL literals instead of out-of-range integer literals.
- Reuse one Salesforce connection per org within a command, and rebuild a rejected session from the saved login with one retry. Locate saved logs by canonical day directory first and index the local store at most once per request.

### Maintenance

- Refresh Salesforce, JSforce and Faye runtime dependencies. The standalone plugin continues to require Node.js 22.19 or later.

## [SF Plugin 0.5.0-next.2](https://github.com/Electivus/Apex-Log-Viewer/compare/sf-plugin-v0.5.0-next.1...sf-plugin-v0.5.0-next.2) (2026-11-09)

Pre-release of `@electivus/plugin-electivus` on the npm `next` dist-tag, alongside VS Code extension pre-release 0.55.9. Install it with `sf plugins install @electivus/plugin-electivus@next`. `latest` stays on 0.4.0.

### Features

- `sf electivus custom-log list --entries` lists the child entries of a transaction source, such as Nebula Logger's `LogEntry__c`, newest first. Each row includes its parent transaction in `log`, and `logColumns` describes the parent's columns. Pass `log.id` to `get --log-id`. Without `--entries`, `list` still returns transactions.
- Entry and event rows include `origin` and mark the logger's own bookkeeping with `system: true`. `sources --json` reports `entryCapabilities`. With `--entries`, `--min-level` filters the entry's level and `--user` filters the user shown on the entry.
- The bundled Custom Logs reference and `apex-log-viewer-cli` skill document entry listing and parent context.

### Fixes

- Custom Logs: time filters on epoch-millisecond fields use decimal SOQL literals, avoiding out-of-range integer errors.
- `sf electivus log status` without `--target-org` now reports the org that `log sync` would use, the project's `target-org` or else the global one, instead of the first org in the `apexlogs/` store. A configured org that was never synced reads `hasState: false`. With no default org and several orgs in the store, the command fails and asks for a target org instead of picking one.

## [SF Plugin 0.5.0-next.1](https://github.com/Electivus/Apex-Log-Viewer/compare/sf-plugin-v0.5.0-next.0...sf-plugin-v0.5.0-next.1) (2026-11-06)

Pre-release of `@electivus/plugin-electivus` on the npm `next` dist-tag, alongside VS Code extension pre-release 0.55.8. Install it with `sf plugins install @electivus/plugin-electivus@next`. `latest` stays on 0.4.0.

### Behavior Changes

- `sf electivus trace-flag apply` and `remove` previews now return `status: "success"` with `dryRun: true`, like `log delete` and `debug-level *`, instead of `status: "dry-run"`.
- `sf electivus trace-flag apply --ttl-minutes` rejects values above 1440 instead of core silently cutting them to 1440.
- `sf electivus log sync` returns `checkpointAdvanced: true` only when the sync moved the checkpoint to a newer log; a repeat sync with nothing new returned `true`.
- `sf electivus debug-level update` now changes only the fields you pass, instead of resetting every other category and the label. Without `--yes`, `debug-level create` and `update` check the picklist values against the org, so the preview fails on a value the real call would reject; a preview now needs a reachable org, and `create` without `--developer-name` exits 2.
- `sf electivus custom-log`: `payloadFields` now lists an array once, as `metrics[].name`, and counts the rows that have any item, instead of one path per index; row `values` keep the indexed paths.

### Features

- Custom Logs: `--payload-fields` accepts `[]` for every array index, as the panel already does, so `metrics[].name` keeps the name of every item and `metrics[0].name` only the first. A `payload.columns` entry such as `metrics[].name`, which the panel shows for every item, now also works when passed to the CLI.
- Custom Logs: read each item of a JSON array in a platform event as its own entry with `payload.entries`, and take roles from payload paths with `{ "path": "..." }`. `--min-level`, `--user`, `get --transaction-id`, transaction grouping and the Apex debug log link then work for each entry. The first entry keeps the id of the event, and later entries add `-<ordinal>` (4 base36 digits) to it. A mapping that does not use the new syntax behaves as before. See `docs/CUSTOM_LOGS.md`.
- Custom Logs: the `sf electivus custom-log capture` result reports `allowance`, the org's remaining and maximum daily event deliveries when the run first took the lease and the run's budget, for every run that connected. A drain that finds another VS Code window or `sf` command capturing stops with `capturedElsewhere` and names that process in `holder` (`surface`, `pid`, `host`, `since`). The `--follow` summary adds the budget and the allowance after `Delivered <n>, stored <m>`.
- Custom Logs: the plugin package ships the Custom Logs reference (`CUSTOM_LOGS.md`) and the JSON Schema of `plugins.electivus.customLogs` in its `reference` directory, built from the repo sources, and the `custom-log` help names the installed path, so the mapping format is readable where GitHub is blocked. The `capture` help and the `apex-log-viewer-cli` skill now state the 5,000-delivery budget fallback, that a run can pass its budget by one response, why a first capture cannot start at the last N events, and where a source's default payload columns are in `sources --json`.
- Agent Skill: the bundled `apex-log-viewer-cli` skill teaches `payload.entries`, `[]` paths in `--payload-fields`, `allowance`, `holder` and what `checkpointAdvanced` means after a repeat sync.

### Fixes

- `sf electivus debug-level create` and `update` no longer fail without `--language`. `create` defaults the language to `en_US`, and `update` no longer needs `--developer-name`.
- `sf electivus doctor` no longer creates `apexlogs/` in the current directory, takes `--workspace-root`, and its `sf` and `cacheLayout` checks now read the CLI's org list and the folders on disk instead of always passing. `log delete` says that it keeps local copies, and its `--workspace-root`, which never did anything, is deprecated and hidden.
- Custom Logs: stop two `sf electivus custom-log capture` runs or VS Code windows from both capturing one event object after a previous holder and a reclaimer of its `capture.lease` have both died. Every event delivered in that overlap counted twice against the org's daily allocation. The fix holds when every process on the workspace runs it.
- Custom Logs: an event that a capture stored just before another process took its lease now shows in that capture. The process that took over receives the event again and stores nothing, so until now neither process showed it, although `custom-log list` did.
- Custom Logs: a `--follow` run on standby now shows a gap that the capturing process opens without storing an event, at its next 2-second check. A run that takes the capture over also shows a gap the previous holder opened just before it stopped.
- Custom Logs: keep the stored position's `lastEvent` at the newest event after a replay that ends in events the store already holds. In a store with no open gap, the next gap could name an older time, and a retention gap could open early.
- Custom Logs: stopping a capture whose connection had dropped now cancels its pending Faye retries, which kept running for seconds under Faye 1.4.2 and later.
- Windows: `custom-log capture` no longer fails with `Cannot write …checkpoint.json: EPERM` when something else has the file open at the moment capture replaces it, such as the panel, the CLI or a standby capture reading the store, an indexer or an antivirus scan. Every file core replaces under `apexlogs/`, `sync-state.json` included, now retries that replace for up to about 1.6 s.

## [SF Plugin 0.5.0-next.0](https://github.com/Electivus/Apex-Log-Viewer/compare/sf-plugin-v0.4.0...sf-plugin-v0.5.0-next.0) (2026-11-04)

Pre-release of `@electivus/plugin-electivus` on the npm `next` dist-tag, alongside VS Code extension pre-release 0.55.7. Install it with `sf plugins install @electivus/plugin-electivus@next`. `latest` stays on 0.4.0.

### Behavior Changes

- `sf electivus trace-flag apply` now creates `DEVELOPER_LOG` trace flags by default, instead of `USER_DEBUG`, because Apex checkpoints (heap dumps) need them. `trace-flag status`, `apply` and `remove` take `--log-type DEVELOPER_LOG|USER_DEBUG` and report the `logType` in `--json`. `status` also reads the other type's flags (`otherLogType`) and says when an active `DEVELOPER_LOG` flag overrides the `USER_DEBUG` level. `remove` deletes every flag of the chosen type, expired ones included. Pass `--log-type USER_DEBUG` to keep the previous behavior.

### Features

- CLI/Plugin: add `sf electivus custom-log sources`, `list`, `get` and `entry` to read the same records from a terminal without the VS Code setting, with `--json` results, cursor paging, `--min-level`, `--user`, `--since`, `--until` and `--payload-fields`.
- CLI/Plugin: add `sf electivus custom-log capture`, which stores the events of an event source and resumes from the stored position. It drains by default and stops when the stream goes quiet, the run reaches its delivery budget, or `--max-time` passes. The budget is about half of what remains of the org's daily allocation, or 5,000 deliveries when Salesforce does not report the allowance. It is checked between responses, so a run can pass it by one response; see `docs/CUSTOM_LOGS.md`. `--follow` prints each stored row until Ctrl-C. Failures exit 1 with next steps in `actions`. `list` and `entry` then read the store with no request to the org. `get` reads the stored events too. When an event maps a request id, as the Nebula Logger sources do, `get` also looks up the linked Apex log in the org, and reports it as unavailable when the org cannot be reached.
- Custom Logs: read Nebula Logger, unlocked or managed, with no configuration, and map other logging objects in `sfdx-project.json` under `plugins.electivus.customLogs`. Platform-event sources map an `event` object, and the built-in `nebula-events` and `nebula-events-managed` sources cover Nebula Logger's `LogEntryEvent__e`. An event source is never chosen implicitly, because every captured event counts against the org's daily delivery allocation. See `docs/CUSTOM_LOGS.md`.
- Custom Logs: captured events go to the local event store under `apexlogs/orgs/<safe-org>/events/<object>/`, shared with the VS Code extension through one `capture.lease` per event object. History outlives Salesforce's 72-hour retention, works offline, keeps 30 days by default (`eventRetentionDays`), and records a possibly missing interval as a gap.
- Agent Skill: the bundled `apex-log-viewer-cli` skill teaches the `custom-log` commands, capture and searching the event store with `rg`, and `apex-debug-investigate` can start from a logging framework's records, capturing event-only logs first.

### Fixes

- Reuse one Salesforce connection per org across the calls a command makes, instead of rebuilding it for each call. Separate `sf electivus` runs do not share a connection. A session Salesforce rejects is rebuilt from the saved login and retried once.
- Logs, search, sync and triage: locate a saved Apex log by probing its canonical day directory first and index the local store at most once per request.

### Maintenance

- Update `@salesforce/core` to 9.2.0.

## [SF Plugin 0.4.0](https://github.com/Electivus/Apex-Log-Viewer/compare/sf-plugin-v0.3.0...sf-plugin-v0.4.0) (2026-09-21)

Independent npm release of `@electivus/plugin-electivus`, containing the debugging workflows from [#1132](https://github.com/Electivus/Apex-Log-Viewer/pull/1132). The VS Code extension and the separate `electivus-debug` agent plugin retain their own versions.

### Features

- Bundle three portable skills for CLI/capture operations, functional investigation and performance analysis: `apex-log-viewer-cli`, `apex-debug-investigate`, and `apex-debug-performance`. Workflows synchronize available logs in bulk, find transactions through local content search, and follow evidence through an authorized correction and verification.
- Add repeatable `sf electivus skill install --skill` and `--all` for offline catalog installation. Without an explicit selection, preserve the existing single-skill default and JSON response. Preflight all selected skills and destinations before writing.
- Add absolute `apexlogsRoot` and `orgLogsRoot` paths and per-log failure codes to sync results. Offline status reports `failedCount` and the canonical log directory when the local org identity is resolved. These fields help agents detect partial syncs and search the correct corpus.

### Agent Plugin Distribution

- Provide the separate `electivus-debug` 0.1.0 repository plugin for Codex, Claude Code and GitHub Copilot, generated from the same skills. It configures the optional official Certinia MCP 2.0.1 with anonymous Apex execution disabled. The npm offline skill installer does not install this MCP runtime or agent-plugin configuration.
- Preserve generated bundle freshness on Windows by using LF for license files; include the upstream BSD notice for the separately downloaded analyzer.

### Tests

- Cover ignored corpus search, org scoping, legacy deduplication, caught exceptions, asynchronous boundaries and incomplete capture with synthetic fixtures and acceptance guidance. Verify cross-agent installation, npm tarball contents, generated plugin freshness and the real pinned analyzer's analysis and execution-refusal behavior.

## [SF Plugin 0.3.0](https://github.com/Electivus/Apex-Log-Viewer/compare/sf-plugin-v0.2.1...sf-plugin-v0.3.0) (2026-09-20)

Independent npm release of `@electivus/plugin-electivus`; the VS Code extension version is unchanged.

### Breaking Changes

- `sf electivus skill install` now selects agents interactively and defaults to project scope. Non-interactive calls require an explicit destination, and JSON results contain an `installations` array. The explicit legacy `--codex-home` flag remains supported. ([#1121](https://github.com/Electivus/Apex-Log-Viewer/pull/1121))

### Features

- Bundle the portable `apex-log-viewer-cli` catalog and supporting resources in npm for installation without GitHub access. Support Claude Code, Codex, GitHub Copilot and Devin presets, project/global/custom destinations, dry-run, idempotence and recoverable force replacement. ([#1121](https://github.com/Electivus/Apex-Log-Viewer/pull/1121))
- Keep `skills/apex-log-viewer-cli` as the vendor-neutral source, with runtime capability checks and update guidance. Repository-based installation through the standard `skills` CLI remains supported, and the npm package includes its README. ([#1033](https://github.com/Electivus/Apex-Log-Viewer/pull/1033))

### Fixes and Maintenance

- Shared log lifecycle: preserve concurrent writers and newer checkpoints in sync state, coordinate version markers and lock ownership, and reject linked cache/state paths before accessing files outside the workspace. These changes are covered by the TypeScript core conformance corpus. ([#1062](https://github.com/Electivus/Apex-Log-Viewer/pull/1062))
- Refresh Salesforce, JSforce and oclif 4 runtime dependencies and their locked transitive dependencies. ([#1112](https://github.com/Electivus/Apex-Log-Viewer/pull/1112)) ([#1119](https://github.com/Electivus/Apex-Log-Viewer/pull/1119))
- Validate offline installation from the npm tarball on Linux, macOS and Windows before release. Manual release dispatch requires the release tag as its workflow ref; publication uses the immutable triggering commit. ([#1121](https://github.com/Electivus/Apex-Log-Viewer/pull/1121))

## [0.54.0](https://github.com/Electivus/Apex-Log-Viewer/compare/v0.52.1...v0.54.0) (2026-07-29)

### Bug Fixes

- Logs/Viewer: keep multiline `System.debug` payloads, including `JSON.serializePretty` output, together and preserve their formatting in the structured log view. ([#1012](https://github.com/Electivus/Apex-Log-Viewer/pull/1012))
- Security/Windows Setup: resolve vulnerable `websocket-driver` versions and execute npm through the known Node.js runtime so cache paths containing spaces or shell metacharacters remain safe. ([#987](https://github.com/Electivus/Apex-Log-Viewer/pull/987))
- CI/Prerelease: set the nightly extension version before installing dependencies so pnpm's manifest verification no longer rejects pre-release packaging. ([#1013](https://github.com/Electivus/Apex-Log-Viewer/pull/1013))

### Chores

- Architecture/Logs: centralize open, replay, tail, search, triage, sync, status, and purge behavior in the shared `ApexLogLifecycle`, with cancellation-safe checkpoints, atomic materialization, bounded concurrency, retention safeguards, and legacy-cache compatibility. ([#988](https://github.com/Electivus/Apex-Log-Viewer/pull/988))
- Release/SF Plugin: publish `@electivus/plugin-electivus` `0.2.1` with the shared log lifecycle and refreshed Salesforce/runtime dependencies. ([#1014](https://github.com/Electivus/Apex-Log-Viewer/pull/1014))
- Security/Supply Chain: enforce pnpm source trust, signature verification, and a strict 24-hour minimum release age while preserving narrowly verified lockfile exceptions and security-update automation. ([#976](https://github.com/Electivus/Apex-Log-Viewer/pull/976))
- Dependencies: refresh the supported Node.js types, formatting, linting, coverage, scripting, Salesforce, UI, CSS, VS Code test, and CodeQL dependency set. ([#956](https://github.com/Electivus/Apex-Log-Viewer/pull/956)) ([#969](https://github.com/Electivus/Apex-Log-Viewer/pull/969)) ([#970](https://github.com/Electivus/Apex-Log-Viewer/pull/970)) ([#972](https://github.com/Electivus/Apex-Log-Viewer/pull/972)) ([#977](https://github.com/Electivus/Apex-Log-Viewer/pull/977)) ([#979](https://github.com/Electivus/Apex-Log-Viewer/pull/979)) ([#981](https://github.com/Electivus/Apex-Log-Viewer/pull/981)) ([#982](https://github.com/Electivus/Apex-Log-Viewer/pull/982)) ([#983](https://github.com/Electivus/Apex-Log-Viewer/pull/983)) ([#984](https://github.com/Electivus/Apex-Log-Viewer/pull/984)) ([#985](https://github.com/Electivus/Apex-Log-Viewer/pull/985)) ([#986](https://github.com/Electivus/Apex-Log-Viewer/pull/986)) ([#1012](https://github.com/Electivus/Apex-Log-Viewer/pull/1012))

### Docs

- Maintainers: add the repository domain model, GitHub issue-tracking workflow, and canonical triage-label guidance. ([4444d53](https://github.com/Electivus/Apex-Log-Viewer/commit/4444d53bfa997e992a821131c5413410b7fbba9e))

## [0.52.1](https://github.com/Electivus/Apex-Log-Viewer/compare/v0.52.0...v0.52.1) (2026-07-17)

### Bug Fixes

- Logs/Search: search downloaded Apex log bodies even when the managed `apexlogs/` cache is excluded by the workspace's ignore files. ([#974](https://github.com/Electivus/Apex-Log-Viewer/pull/974))

## [0.52.0](https://github.com/Electivus/Apex-Log-Viewer/compare/v0.50.0...v0.52.0) (2026-07-11)

### Features

- Architecture: introduce private `@alv/core` and `@alv/protocol` workspace packages so the VS Code extension and Salesforce CLI plugin share runtime behavior and contracts without coupling their delivery artifacts. ([#964](https://github.com/Electivus/Apex-Log-Viewer/pull/964))
- Extension: execute the shared TypeScript core in-process, remove the embedded Salesforce plugin runner from the VSIX, and move commands, views, and settings to the `electivus.apexLogViewer.*` namespace. ([#964](https://github.com/Electivus/Apex-Log-Viewer/pull/964))
- CLI/Plugin: expose each `sf electivus` operation as an independent `SfCommand` with singular topic names, declarative flags, and camel-case JSON results. ([#964](https://github.com/Electivus/Apex-Log-Viewer/pull/964))

### Bug Fixes

- Logs/Triage: replace the external parser fork with the shared TypeScript analyzer used by the CLI and extension, preserving structured validation, DML, assertion, rollback, fatal exception, and serialized-payload diagnostics without a native tree-sitter install. ([#962](https://github.com/Electivus/Apex-Log-Viewer/pull/962))

### Chores

- Build: migrate the JavaScript repository to a pnpm workspace with a single `pnpm-lock.yaml` and package-scoped manifests. ([#964](https://github.com/Electivus/Apex-Log-Viewer/pull/964))
- Build/Tooling: remove unused Nx and stale Rust-era configuration, resolve npm deprecation warnings, and refresh the supported TypeScript, Salesforce, UI, and HTTP dependency set. ([#930](https://github.com/Electivus/Apex-Log-Viewer/pull/930)) ([#932](https://github.com/Electivus/Apex-Log-Viewer/pull/932)) ([#933](https://github.com/Electivus/Apex-Log-Viewer/pull/933)) ([#943](https://github.com/Electivus/Apex-Log-Viewer/pull/943)) ([#944](https://github.com/Electivus/Apex-Log-Viewer/pull/944)) ([#952](https://github.com/Electivus/Apex-Log-Viewer/pull/952)) ([#954](https://github.com/Electivus/Apex-Log-Viewer/pull/954)) ([#957](https://github.com/Electivus/Apex-Log-Viewer/pull/957))
- Localization: migrate extension strings and generated language bundles to the VS Code localization APIs. ([#951](https://github.com/Electivus/Apex-Log-Viewer/pull/951))
- CI: remove redundant commit-policy workflows and require the real-org Playwright aggregate gate on pull requests. ([#953](https://github.com/Electivus/Apex-Log-Viewer/pull/953)) ([#964](https://github.com/Electivus/Apex-Log-Viewer/pull/964))
- Extension: require VS Code 1.105+ so the extension host provides Node.js 22.19+, and update packaged requirements text. ([#946](https://github.com/Electivus/Apex-Log-Viewer/pull/946)) ([#947](https://github.com/Electivus/Apex-Log-Viewer/pull/947))
- CLI/Plugin: require Node.js 22.19+ for the standalone Salesforce CLI plugin to match the dependency runtime baseline. ([#948](https://github.com/Electivus/Apex-Log-Viewer/pull/948))
- Release/SF Plugin: publish `@electivus/plugin-electivus` `0.2.0` as the first independently delivered plugin backed by the shared TypeScript core. ([#950](https://github.com/Electivus/Apex-Log-Viewer/pull/950)) ([#964](https://github.com/Electivus/Apex-Log-Viewer/pull/964))

### Tests

- E2E/CI: isolate pooled scratch orgs per test, cache reusable setup, validate telemetry, and let atomic pool leases bound parallel real-org workflows without GitHub-level serialization. ([#955](https://github.com/Electivus/Apex-Log-Viewer/pull/955)) ([#958](https://github.com/Electivus/Apex-Log-Viewer/pull/958)) ([#959](https://github.com/Electivus/Apex-Log-Viewer/pull/959)) ([#960](https://github.com/Electivus/Apex-Log-Viewer/pull/960)) ([#961](https://github.com/Electivus/Apex-Log-Viewer/pull/961)) ([#963](https://github.com/Electivus/Apex-Log-Viewer/pull/963)) ([#964](https://github.com/Electivus/Apex-Log-Viewer/pull/964))

## [0.50.0](https://github.com/Electivus/Apex-Log-Viewer/compare/v0.48.1...v0.50.0) (2026-07-07)

### Features

- CLI/Plugin: migrate `sf electivus ...` to native TypeScript plugin commands and bundle the embedded sf electivus plugin runner inside the VS Code extension.
- CLI/Skills: bundle the Apex Log Viewer Codex skill in the repo and add `sf electivus skills install` to install it into the user's Codex skills directory.

### Bug Fixes

- Logs/Search: remove runtime `logs search`/`search/query`, restore VS Code panel search through packaged ripgrep over local log files, and keep `logs sync` removing legacy `log-index.sqlite` files from older runtime versions.
- Runtime: remove the Rust app-server/daemon path, native runtime bundles, and `electivus.apexLogs.runtimePath` setting in favor of the embedded plugin process.
- Extension/Packaging: resolve the embedded sf runner from installed VSIX layouts, run the packaged runner through a real Node executable when available, and fall back to Electron-as-Node if Node cannot start.
- Release/Packaging: fix pre-release dependency installation and Windows npm invocation so all VSIX target jobs can package consistently.
- Runtime/Auth: prepare for Salesforce CLI credential redaction by resolving tokens and SFDX auth URLs through explicit `sf org auth show-*` commands, with fallback for older CLI versions.
- Runtime/Orgs: avoid slow `sf org list` startup/plugin work by reading local Salesforce org state first, and cache/coalesce shared runtime auth resolution to reduce repeated `sf org display` calls during refresh and sync.
- Logs/Telemetry: skip redundant background log syncs during rapid refreshes and emit coarse error-code buckets for refresh, org, debug level, and runtime failures.
- Logs: deprecate the Code Unit table column and filter, relying on local full-log search instead and avoiding the extra cached-log scan used to populate that column.

### Chores

- Release/SF Plugin: bump `@electivus/plugin-electivus` to `0.1.18` for the next independent Salesforce CLI plugin npm release.
- CLI/Runtime: bump the standalone runtime train to `0.1.16` so the CLI release packages the Codex skill installer, local org-state startup path, and shared runtime fixes.
- Release/CLI: publish npm CLI packages through npm Trusted Publishers/OIDC instead of long-lived `NPM_TOKEN` credentials.
- Build: migrate the development, CI, and packaging Node.js baseline to Node.js 24 LTS.
- Dependencies: resolve npm audit findings in the workspace lockfile.
- Telemetry/Azure Monitor: fix usage-report KQL generation and docs for workspace-backed Application Insights queries.

## [0.48.1](https://github.com/Electivus/Apex-Log-Viewer/compare/v0.48.0...v0.48.1) (2026-05-08)

### Bug Fixes

- Packaging/Open VSX: keep the packaged extension display name and description literal in `package.json` so Open VSX accepts the generated VSIX metadata.

## [0.48.0](https://github.com/Electivus/Apex-Log-Viewer/compare/v0.46.0...v0.48.0) (2026-05-08)

### Features

- Runtime/Logs: share the Rust `logs/sync` path between CLI and extension, index synced log bodies in `apexlogs/.alv/log-index.sqlite`, add `logs index rebuild`, and let Refresh Logs start sync in the background before rerunning triage/search.

### Bug Fixes

- Telemetry/Azure Monitor: emit path-safe daemon request method names and ignore legacy redacted method aggregates in the daemon degradation alert so alerts identify actionable runtime methods. ([#785](https://github.com/Electivus/Apex-Log-Viewer/pull/785))
- Logs/Tail: increase webview startup timing windows so slow corporate machines can finish VS Code webview/service-worker bootstrap before the extension retries the mount.
- Logs/Tail: retain webview context while hidden, avoid placeholder remounts during hide/show, and add a diagnostics package command with lifecycle evidence for service-worker/bootstrap failures.

### Chores

- CLI/Runtime: bump the standalone runtime train to `0.1.11` so extension prereleases package the SQLite-backed log sync/index runtime.

## [0.46.0](https://github.com/Electivus/Apex-Log-Viewer/compare/v0.44.0...v0.46.0) (2026-04-29)

### Bug Fixes

- Logs/Runtime: make the org-first dated cache layout canonical, stop reading or writing legacy flat log files, keep unknown log dates under `unknown-date`, and preserve local cache reuse during bulk saves when org auth is unavailable. ([#765](https://github.com/Electivus/Apex-Log-Viewer/pull/765))

### Chores

- CLI/Runtime: bump the standalone runtime train to `0.1.10` so the extension release packages the org-first-only runtime assets.

## [0.44.0](https://github.com/Electivus/Apex-Log-Viewer/compare/v0.42.0...v0.44.0) (2026-04-24)

### Bug Fixes

- Runtime/Logs: include sanitized runtime request/response payloads and propagate Salesforce HTTP failure status, URL, response body, and transport causes in trace logging so log refresh errors are diagnosable without exposing auth tokens. ([#751](https://github.com/Electivus/Apex-Log-Viewer/pull/751)) ([#753](https://github.com/Electivus/Apex-Log-Viewer/pull/753))
- CLI/Logs: bump the bundled runtime train to `0.1.9` and make `logs sync` print the propagated Salesforce HTTP status, URL, response body, and causes in both text and `--json` error output. ([#755](https://github.com/Electivus/Apex-Log-Viewer/pull/755)) ([#757](https://github.com/Electivus/Apex-Log-Viewer/pull/757))
- Runtime/CLI: trust native OS TLS roots and system proxy settings so CLI and bundled runtime requests succeed in corporate MITM environments on Windows, macOS, and Linux. ([#756](https://github.com/Electivus/Apex-Log-Viewer/pull/756))
- Tests/Extension: restore VS Code 1.90 extension-host compatibility. ([#743](https://github.com/Electivus/Apex-Log-Viewer/pull/743))
- CI/Prerelease: compute unique nightly pre-release versions and keep Claude review on the default model. ([#745](https://github.com/Electivus/Apex-Log-Viewer/pull/745)) ([#752](https://github.com/Electivus/Apex-Log-Viewer/pull/752))

### Tests

- E2E/Proxy: add an authenticated proxy lab for runtime and extension networking coverage. ([#754](https://github.com/Electivus/Apex-Log-Viewer/pull/754))

### Chores

- GitHub/Automation: add the Claude Code GitHub workflow. ([#742](https://github.com/Electivus/Apex-Log-Viewer/pull/742))

## [0.42.0](https://github.com/Electivus/Apex-Log-Viewer/compare/v0.40.0...v0.42.0) (2026-04-20)

### Bug Fixes

- Build/Runtime: verify the bundled `linux-x64` runtime compatibility path for older-glibc environments and update `rustls-webpki` to a patched release so CI and published binaries stay aligned. ([#727](https://github.com/Electivus/Apex-Log-Viewer/pull/727)) ([#731](https://github.com/Electivus/Apex-Log-Viewer/pull/731))
- E2E/Windows: fix support-extension installation so Windows end-to-end runs can bootstrap the helper extension reliably. ([#732](https://github.com/Electivus/Apex-Log-Viewer/pull/732))
- Tail/Logs: remove the webview troubleshooting command and harden Logs/Tail webviews for destroy-and-remount lifecycles by delaying mounts until visibility stabilizes, timing out failed boots silently, replaying provider-side snapshots, and persisting only UI state in the webview. ([#733](https://github.com/Electivus/Apex-Log-Viewer/pull/733))

### Docs

- Maintainers/Docs: refresh AGENTS and repository workflow guidance so local build, test, release, and repo-navigation instructions match the current project layout. ([#730](https://github.com/Electivus/Apex-Log-Viewer/pull/730))

## [0.40.0](https://github.com/Electivus/Apex-Log-Viewer/compare/v0.38.0...v0.40.0) (2026-04-13)

### Features

- CLI/Logs: add a local-first Rust CLI logs workflow with `logs sync`, `logs status`, and `logs search`, backed by an org-first `apexlogs/` layout and incremental sync state under `apexlogs/.alv/`. ([#689](https://github.com/Electivus/Apex-Log-Viewer/pull/689))
- CLI/Logs: make `logs sync` fetch ApexLog rows and bodies directly over the Salesforce Tooling REST API after reusing `sf org display` for auth, and add a `--concurrency` flag to control parallel body downloads. ([#695](https://github.com/Electivus/Apex-Log-Viewer/pull/695))

### Bug Fixes

- CLI/npm: publish the global meta package with both `alv` and `apex-log-viewer` shims so Windows and other npm installs expose the familiar long command name too. ([#686](https://github.com/Electivus/Apex-Log-Viewer/pull/686)) ([#693](https://github.com/Electivus/Apex-Log-Viewer/pull/693))
- Docs/Marketplace: point README banner and screenshot images at the actual published extension asset paths so GitHub and the VS Code Marketplace render them instead of broken placeholders. ([#715](https://github.com/Electivus/Apex-Log-Viewer/pull/715))
- Runtime/Logs: avoid repeated recursive cache walks during CLI log search by indexing candidate local log paths once per request while preserving org-first and legacy-layout fallback behavior. ([#699](https://github.com/Electivus/Apex-Log-Viewer/pull/699))
- Runtime/Logs: reduce startup request fan-out by letting the Logs panel fetch rows without waiting for org bootstrap/auth hydration, coalescing concurrent runtime `org/list` and `org/auth` requests, reusing auth during log-body preload, and avoiding redundant login-shell PATH probes when the current Windows PATH already resolves `sf`. ([#669](https://github.com/Electivus/Apex-Log-Viewer/pull/669)) ([#657](https://github.com/Electivus/Apex-Log-Viewer/pull/657))
- Runtime/Logs: stop repeated recursive cached-log scans by resolving saved log paths through the shared Rust lookup first, caching runtime hits in-process, and limiting the extension's local fallback to the supported `orgs/<org>/logs/<day>/` layout plus legacy flat files. ([#698](https://github.com/Electivus/Apex-Log-Viewer/pull/698))
- Tail/Logs: keep Tail webviews from re-running bootstrap work before the webview is ready, and stop advertising cancellation for Logs org listing when the backend work is not actually cancellable yet. ([60aa94e](https://github.com/Electivus/Apex-Log-Viewer/commit/60aa94eac202757bdee4c062d5914b0b7037beaa))
- Runtime/Packaging: publish the bundled `linux-x64` sidecar from `x86_64-unknown-linux-musl` so the extension runtime works in older-glibc environments such as Agentforce Vibes IDE / Salesforce Code Builder. ([#712](https://github.com/Electivus/Apex-Log-Viewer/pull/712))

### Chores

- Maintainers: add an independent Rust CLI release train with `rust-v...` tags, GitHub release assets, and npm native/meta packages while leaving `crates.io` for a later phase. ([#679](https://github.com/Electivus/Apex-Log-Viewer/pull/679))

### Tests

- Runtime/Logs: add targeted coverage for concurrent startup behavior, runtime request coalescing, auth-hint reuse during log downloads, Tail ready-state refresh gating, and Windows PATH resolution fast paths. ([#669](https://github.com/Electivus/Apex-Log-Viewer/pull/669)) ([#657](https://github.com/Electivus/Apex-Log-Viewer/pull/657))
- CLI/Logs: add Rust runtime coverage for REST log listing/body download, API-version fallback, and sync throughput with concurrent body downloads. ([#689](https://github.com/Electivus/Apex-Log-Viewer/pull/689)) ([#695](https://github.com/Electivus/Apex-Log-Viewer/pull/695))

## [0.38.0](https://github.com/Electivus/Apex-Log-Viewer/compare/v0.36.0...v0.38.0) (2026-03-27)

### Features

- Logs/Tail: add optional editor-area tabs for the main Logs and Tail webviews, keeping the default docked panels intact while letting users move those sessions into other editor groups or windows. ([#643](https://github.com/Electivus/Apex-Log-Viewer/pull/643))

### Bug Fixes

- Tail/Docs: refresh the Tail view bootstrap when reopening it, keep debug-level selection resilient for scratch-org flows, and close VS Code auxiliary UI during docs capture so maintainer screenshots stay stable and complete. ([#642](https://github.com/Electivus/Apex-Log-Viewer/pull/642))
- CLI/Debug Flags: stop retrying redundant Salesforce auth commands after terminal auth/default-org failures, preserve clearer user-facing auth guidance, and cache the active user debug-level lookup so repeated Debug Flags reads avoid unnecessary TraceFlag round trips. ([#650](https://github.com/Electivus/Apex-Log-Viewer/pull/650))

### Docs

- README/docs assets: reposition the extension story around search, snippets, triage, the dedicated log viewer, and refreshed static screenshots generated from a realistic scratch-org scenario. ([#642](https://github.com/Electivus/Apex-Log-Viewer/pull/642))

### Chores

- Build/compatibility: lower the published VS Code engine baseline to `^1.90.0`, raise the Node runtime floor to `>=22.15.1`, align compile-time VS Code/Node typings with those minimums, and make CI consume `.nvmrc` so our compatibility contract matches the official Salesforce extensions. ([#644](https://github.com/Electivus/Apex-Log-Viewer/pull/644))
- Automation/maintainers: remove the repo-local `babysit-pr` skill from the repository now that PR monitoring no longer depends on that checked-in workflow. ([#648](https://github.com/Electivus/Apex-Log-Viewer/pull/648))

### Tests

- Docs/E2E: add a manual `npm run docs:screenshots` flow that seeds deterministic scratch-org data, captures the README PNG set, and exercises the refreshed docs-maintenance path. ([#642](https://github.com/Electivus/Apex-Log-Viewer/pull/642))
- Logs/Tail: cover editor-area commands, singleton editor panels, editor-hosted webview lifecycle, and telemetry catalog updates for the new editor-entry flows. ([#643](https://github.com/Electivus/Apex-Log-Viewer/pull/643))
- CLI/Debug Flags: cover terminal auth short-circuiting, cached active debug-level reads, and cache invalidation after trace-flag updates. ([#650](https://github.com/Electivus/Apex-Log-Viewer/pull/650))
- E2E/CI: require explicit Dev Hub configuration, add scratch-org pool infrastructure with parallel CI support, and cover default-alias plus cleanup auth-url fallbacks for pooled scratch-org reuse. ([#645](https://github.com/Electivus/Apex-Log-Viewer/pull/645)) ([#646](https://github.com/Electivus/Apex-Log-Viewer/pull/646)) ([#647](https://github.com/Electivus/Apex-Log-Viewer/pull/647)) ([#649](https://github.com/Electivus/Apex-Log-Viewer/pull/649))

## [0.36.0](https://github.com/Electivus/Apex-Log-Viewer/compare/v0.34.0...v0.36.0) (2026-03-23)

### Features

- Telemetry: expand observability coverage with sanitized Logs search/filter and Debug Flags user-search events, classified CLI failure codes, and updated telemetry schema coverage for Azure Monitor analysis. ([#634](https://github.com/Electivus/Apex-Log-Viewer/pull/634))

### Bug Fixes

- Maintainers/automation: make the repo-local `babysit-pr` watcher understand Copilot feedback, keep Codex Eyes reviews in the in-review state, and consolidate trusted bot review handling so readiness tracking matches actual mergeability. ([#633](https://github.com/Electivus/Apex-Log-Viewer/pull/633)) ([#637](https://github.com/Electivus/Apex-Log-Viewer/pull/637)) ([#640](https://github.com/Electivus/Apex-Log-Viewer/pull/640))

### Chores

- Maintainers/automation: add the repo-local `babysit-pr` skill and supporting scripts for PR monitoring workflows. ([#627](https://github.com/Electivus/Apex-Log-Viewer/pull/627))
- Telemetry/ops: add versioned Azure Monitor infrastructure, workbook scaffolding, deployment/report helpers, and docs/CI updates for telemetry-enabled validation flows. ([#632](https://github.com/Electivus/Apex-Log-Viewer/pull/632))
- Docs/specs: remove outdated support-minimization and lazy-replay planning documents and replace them with the finalized new-window launch design. ([#626](https://github.com/Electivus/Apex-Log-Viewer/pull/626)) ([226f978](https://github.com/Electivus/Apex-Log-Viewer/commit/226f978ddbb3d8daab3843f8c0d2189062e5b208)) ([54e89e9](https://github.com/Electivus/Apex-Log-Viewer/commit/54e89e9b00f0bbe6db6d7e8a0a6ac4a797c31c50)) ([a9b73fb](https://github.com/Electivus/Apex-Log-Viewer/commit/a9b73fb3ce4984b3b6bbe5173583fec201f3294e))

### Tests

- E2E/CI: reuse a shared scratch org in GitHub Actions, serialize concurrent runs, rotate the auth URL, and extend scratch-org reuse coverage. ([#628](https://github.com/Electivus/Apex-Log-Viewer/pull/628))

## [0.34.0](https://github.com/Electivus/Apex-Log-Viewer/compare/v0.32.0...v0.34.0) (2026-03-20)

### Features

- Debug Flags: add special-target facilitators for `Automated Process` and `Platform Integration` directly in the panel, including aggregated status plus apply/remove flows across all matching active `USER_DEBUG` trace-flag targets. ([#585](https://github.com/Electivus/Apex-Log-Viewer/pull/585)) ([#589](https://github.com/Electivus/Apex-Log-Viewer/pull/589))
- Logs: surface a compact triage reason badge beside the existing error badge when the parser provides a primary reason for an error row. ([#611](https://github.com/Electivus/Apex-Log-Viewer/pull/611))
- Open Log View: add an async diagnostics sidebar with parser-backed triage results, clickable error navigation, and row highlighting that keeps the active diagnostic visible through filters and search. ([#615](https://github.com/Electivus/Apex-Log-Viewer/pull/615))
- Telemetry: enforce a public telemetry schema via `telemetry.json`, standardize `outcome` handling across events, and fold activation timing into `extension.activate` instead of emitting a separate duration event. ([#595](https://github.com/Electivus/Apex-Log-Viewer/pull/595))

### Bug Fixes

- Debug Flags: reset panel state when switching orgs so trace-flag selections and banners do not leak across connections. ([#587](https://github.com/Electivus/Apex-Log-Viewer/pull/587))
- Open Log View: map diagnostics with duplicated Apex line numbers to the matching log event type so sidebar clicks land on the correct row. ([#616](https://github.com/Electivus/Apex-Log-Viewer/pull/616))
- Open Log View: show an explicit unavailable state in the diagnostics sidebar when async triage fails instead of implying the log is clean. ([#615](https://github.com/Electivus/Apex-Log-Viewer/pull/615))
- Open Log View: reset the diagnostics severity filter when opening or refreshing a log so hidden sidebar state does not suppress new results. ([#615](https://github.com/Electivus/Apex-Log-Viewer/pull/615))
- Open Log View: re-scroll the virtualized log list when switching between diagnostics that collapse onto the same rendered row. ([#615](https://github.com/Electivus/Apex-Log-Viewer/pull/615))
- Open Log View: keep severity filters honest by showing the empty sidebar state when no diagnostics match the selected filter instead of falling back to the primary summary card. ([#615](https://github.com/Electivus/Apex-Log-Viewer/pull/615))
- Open Log View: preserve parser-reported line numbers and `primaryReason` summaries in sidebar diagnostics even when mapping cannot resolve a rendered row. ([#611](https://github.com/Electivus/Apex-Log-Viewer/pull/611)) ([#615](https://github.com/Electivus/Apex-Log-Viewer/pull/615))
- Open Log View: preserve the rendered bracketed line number in diagnostics when fallback mapping has to jump by physical row position. ([#615](https://github.com/Electivus/Apex-Log-Viewer/pull/615))
- Webview: add a built-in troubleshooting command for the recurring VS Code webview service-worker failure, including direct guidance to the correct `Service Worker` cache folder for `Code` vs `Code - Insiders`. ([#594](https://github.com/Electivus/Apex-Log-Viewer/pull/594))
- Debug Flags: resolve special trace-flag targets for `Automated Process` and `Platform Integration` by active Salesforce user type instead of relying on specific user names. ([#610](https://github.com/Electivus/Apex-Log-Viewer/pull/610))
- Telemetry: make `telemetry.json` resolution resilient to stale extension roots and host working-directory differences so schema-guarded telemetry keeps working across runtime and test environments. ([#610](https://github.com/Electivus/Apex-Log-Viewer/pull/610))

### Refactors

- Salesforce runtime: migrate the extension's Salesforce access layer from CLI-driven flows to `jsforce` while preserving existing log and trace-flag behaviors. ([#592](https://github.com/Electivus/Apex-Log-Viewer/pull/592))

### Chores

- Docs/maintainers: refresh repo workflow guidance, Codex environment setup, and telemetry review documentation for the current release process. ([#586](https://github.com/Electivus/Apex-Log-Viewer/pull/586)) ([#590](https://github.com/Electivus/Apex-Log-Viewer/pull/590)) ([#595](https://github.com/Electivus/Apex-Log-Viewer/pull/595))
- Dependencies/tooling: refresh selected runtime, dev, parser, and workflow dependencies across the extension toolchain, including grouped npm updates and the latest GitHub Actions login action. ([#591](https://github.com/Electivus/Apex-Log-Viewer/pull/591)) ([#606](https://github.com/Electivus/Apex-Log-Viewer/pull/606)) ([#612](https://github.com/Electivus/Apex-Log-Viewer/pull/612)) ([#613](https://github.com/Electivus/Apex-Log-Viewer/pull/613)) ([#617](https://github.com/Electivus/Apex-Log-Viewer/pull/617)) ([#618](https://github.com/Electivus/Apex-Log-Viewer/pull/618)) ([#619](https://github.com/Electivus/Apex-Log-Viewer/pull/619)) ([#620](https://github.com/Electivus/Apex-Log-Viewer/pull/620)) ([#621](https://github.com/Electivus/Apex-Log-Viewer/pull/621)) ([#622](https://github.com/Electivus/Apex-Log-Viewer/pull/622)) ([#623](https://github.com/Electivus/Apex-Log-Viewer/pull/623))

### Tests

- Webview: add coverage for platform-specific `Service Worker` cache path resolution and keep activation tests asserting the troubleshooting command stays registered. ([#594](https://github.com/Electivus/Apex-Log-Viewer/pull/594))
- Telemetry: add contract coverage for schema-declared event names, required `outcome` fields, activation-duration modeling, wrapper-side filtering of undeclared properties and measurements, and a dedicated `npm run test:e2e:telemetry` flow against the test App Insights resource. ([#595](https://github.com/Electivus/Apex-Log-Viewer/pull/595))
- Debug Flags: update unit and E2E-helper coverage so special trace-flag targets are discovered by active user type, default missing special-target names to the queried fallback label, and keep special-target timestamp aggregation cases covered. ([#588](https://github.com/Electivus/Apex-Log-Viewer/pull/588)) ([#589](https://github.com/Electivus/Apex-Log-Viewer/pull/589)) ([#593](https://github.com/Electivus/Apex-Log-Viewer/pull/593))
- Testing/CI: speed up E2E harness setup and ignore the false coverage environment flag in `run-tests-cli` so the CI-equivalent suite stays stable. ([#598](https://github.com/Electivus/Apex-Log-Viewer/pull/598)) ([#614](https://github.com/Electivus/Apex-Log-Viewer/pull/614))

## [0.32.0](https://github.com/Electivus/Apex-Log-Viewer/compare/v0.30.0...v0.32.0) (2026-03-09)

### Features

- Activation: auto-activate when the open workspace contains `sfdx-project.json`, while keeping standalone Apex log files and explicit Apex Logs commands working on demand. ([#575](https://github.com/Electivus/Apex-Log-Viewer/pull/575))

### Bug Fixes

- Replay: remove the Apex Replay Debugger as a hard startup dependency so the extension activates without waiting on Replay Debugger and still loads replay support lazily on demand. ([#583](https://github.com/Electivus/Apex-Log-Viewer/pull/583))
- Activation: continue scanning multi-root workspaces after project read errors and ignore unusable Salesforce project roots before CLI/API preload work starts. ([#575](https://github.com/Electivus/Apex-Log-Viewer/pull/575))

### Chores

- Testing: keep Playwright E2E support extensions minimal per scenario instead of installing the full Salesforce Extension Pack by default, which avoids intrusive Agentforce Vibes UI noise in the test host. ([#583](https://github.com/Electivus/Apex-Log-Viewer/pull/583))

### Tests

- Activation/replay: add manifest coverage for the lazy Replay Debugger startup contract and keep replay-specific environments installing support extensions explicitly. ([#583](https://github.com/Electivus/Apex-Log-Viewer/pull/583))
- E2E: add launcher coverage for per-scenario support extensions and dismiss visible VS Code notifications before sensitive debug-flags/replay interactions. ([#583](https://github.com/Electivus/Apex-Log-Viewer/pull/583))
- Activation: add unit coverage for multi-root Salesforce project detection and for gating `sourceApiVersion`/CLI preload work behind Salesforce-project-aware activation. ([#575](https://github.com/Electivus/Apex-Log-Viewer/pull/575))
- Telemetry: add unit coverage for production-only reporter activation, connection-string precedence, and send-failure handling. ([#574](https://github.com/Electivus/Apex-Log-Viewer/pull/574))

## [0.30.0](https://github.com/Electivus/Apex-Log-Viewer/compare/v0.28.0...v0.30.0) (2026-03-08)

### Features

- Telemetry: enable the published VSIX to send production App Insights events through the checked-in connection string while preserving VS Code opt-out and environment-variable overrides. ([#572](https://github.com/Electivus/Apex-Log-Viewer/pull/572))

## [0.28.0](https://github.com/Electivus/Apex-Log-Viewer/compare/v0.26.0...v0.28.0) (2026-03-08)

### Features

- Debug Flags: add a `Debug Level Manager` to create, edit, preset, and delete `DebugLevel` records directly in the panel while keeping the existing `USER_DEBUG` trace-flag flow intact. ([#569](https://github.com/Electivus/Apex-Log-Viewer/pull/569))

### Chores

- Replay/testing: default development and integration-test dependency installs to the Salesforce Extension Pack, while still installing Apex Replay Debugger explicitly for isolated hosts and keeping the published runtime dependency narrowed. ([#569](https://github.com/Electivus/Apex-Log-Viewer/pull/569))
- Dependencies/workflows: update selected runtime/dev packages and GitHub Actions artifact steps across CI and nightly pre-release packaging. ([#550](https://github.com/Electivus/Apex-Log-Viewer/pull/550)) ([#552](https://github.com/Electivus/Apex-Log-Viewer/pull/552)) ([#553](https://github.com/Electivus/Apex-Log-Viewer/pull/553)) ([#554](https://github.com/Electivus/Apex-Log-Viewer/pull/554)) ([#555](https://github.com/Electivus/Apex-Log-Viewer/pull/555)) ([#557](https://github.com/Electivus/Apex-Log-Viewer/pull/557)) ([#558](https://github.com/Electivus/Apex-Log-Viewer/pull/558)) ([#559](https://github.com/Electivus/Apex-Log-Viewer/pull/559)) ([#560](https://github.com/Electivus/Apex-Log-Viewer/pull/560)) ([#561](https://github.com/Electivus/Apex-Log-Viewer/pull/561)) ([#562](https://github.com/Electivus/Apex-Log-Viewer/pull/562)) ([#563](https://github.com/Electivus/Apex-Log-Viewer/pull/563)) ([#564](https://github.com/Electivus/Apex-Log-Viewer/pull/564)) ([#565](https://github.com/Electivus/Apex-Log-Viewer/pull/565))
- Docs: document the stable release checklist for maintainers. ([#568](https://github.com/Electivus/Apex-Log-Viewer/pull/568))

### Tests

- Debug Flags: add unit, webview, and Playwright E2E coverage for `DebugLevel` CRUD and compatible tooling queries used by the new manager flow. ([#569](https://github.com/Electivus/Apex-Log-Viewer/pull/569))

## [0.26.0](https://github.com/Electivus/Apex-Log-Viewer/compare/v0.24.0...v0.26.0) (2026-03-02)

### Features

- Logs: add a `Clear logs` action (delete all org logs or only the authenticated user's logs) with confirmation + progress. ([#551](https://github.com/Electivus/Apex-Log-Viewer/pull/551))
- Debug Flags: add a `Clear logs` menu to quickly delete Apex logs without leaving the panel. ([#551](https://github.com/Electivus/Apex-Log-Viewer/pull/551))

### Bug Fixes

- Debug Flags: surface apply/remove failures as VS Code error notifications (not just in-panel banners), and add a storage-full hint + shortcut to clear org logs. ([#551](https://github.com/Electivus/Apex-Log-Viewer/pull/551))
- Logs toolbar: normalize the `Errors only` control sizing. ([#549](https://github.com/Electivus/Apex-Log-Viewer/pull/549))
- Logs: ensure initial Refresh honors the project default org from `.sf/.sfdx` config when present. ([#551](https://github.com/Electivus/Apex-Log-Viewer/pull/551))
- Replay: avoid false “Apex Replay Debugger is unavailable” toasts when the dependency extension is installed but not yet activated (and clarify remote install guidance). ([#566](https://github.com/Electivus/Apex-Log-Viewer/pull/566))

### Chores

- Replay: narrow VS Code `extensionDependencies` to the Apex Replay Debugger extension (instead of the full Salesforce Extension Pack). ([#566](https://github.com/Electivus/Apex-Log-Viewer/pull/566))

### Tests

- Logs: add unit coverage for ApexLog cleanup listing + deletion workflows. ([#551](https://github.com/Electivus/Apex-Log-Viewer/pull/551))
- Replay: add unit + Playwright E2E coverage for launching replay debugger from the Logs table. ([#566](https://github.com/Electivus/Apex-Log-Viewer/pull/566))

## [0.24.0](https://github.com/Electivus/Apex-Log-Viewer/compare/v0.22.0...v0.24.0) (2026-02-24)

### Features

- Testing: add Playwright E2E coverage against a real scratch org (Dev Hub + seeded Apex log). Also adds a manual GitHub Actions workflow for opt-in validation.
- Debug Flags: add a dedicated editor panel to configure `USER_DEBUG` TraceFlags for active users, accessible from both Logs and Tail toolbars.
- Logs: add an explicit `Download all logs` action with confirmation, progress feedback, and completion summary; search now reports pending logs without implicit multi-log fallback. ([#541](https://github.com/Electivus/Apex-Log-Viewer/issues/541))
- Logs: always download full Apex log bodies in the Logs view so content search and derived metadata no longer depend on partial-header requests; removes the `electivus.apexLogs.enableFullLogSearch` setting.
- Logs: replace infinite scroll with a manual `Load more` button below the listing.
- Logs: add an `Errors only` filter with progressive full-body scanning across the current log listing (including additional pages) and inline row badges for detected errors. ([#542](https://github.com/Electivus/Apex-Log-Viewer/issues/542))

### Bug Fixes

- CLI: add an optional `electivus.apexLogs.cliPath` setting to help VS Code find the Salesforce CLI (`sf`) when PATH inheritance is limited (for example when launched from the OS GUI).
- Debug Flags: fix user search queries for orgs that reject SOQL `ESCAPE` in `LIKE` clauses, avoiding HTTP 400/MALFORMED_QUERY and keeping filtered results consistent.
- Workspace: serialize `.gitignore` updates for `apexlogs/` so concurrent log-directory setup no longer appends duplicate entries. ([#503](https://github.com/Electivus/Apex-Log-Viewer/issues/503))
- Replay: install the Salesforce Extension Pack automatically via VS Code extension dependencies (no manual activation/install prompts).

### Chores

- Repo: revert monorepo layout back to a single-root extension structure.
- CLI: remove the Rust CLI package, Cargo workspace files, and CLI npm release workflow.

### Tests

- Debug Flags: add unit/webview coverage for user trace-flag apply/remove flows and add a Playwright E2E scenario for the new editor panel.
- Debug Flags: split filter behavior into a dedicated Playwright E2E spec and assert that search interactions do not surface backend error banners.
- Workspace: add a concurrency regression test to verify `ensureApexLogsDir` writes at most one `apexlogs/` entry to `.gitignore`.

## [0.22.0](https://github.com/Electivus/Apex-Log-Viewer/compare/v0.20.0...v0.22.0) (2026-02-13)

### ⚠ BREAKING CHANGES

- Build: require Node 22 and VS Code 1.101 for extension development and installation compatibility. ([#412](https://github.com/Electivus/Apex-Log-Viewer/pull/412)) ([bc8acb7](https://github.com/Electivus/Apex-Log-Viewer/commit/bc8acb7))

### Features

- Repo: migrate to a monorepo layout and add the Rust CLI package `apex-log-viewer-cli`. ([#439](https://github.com/Electivus/Apex-Log-Viewer/pull/439)) ([230d324](https://github.com/Electivus/Apex-Log-Viewer/commit/230d324))
- Distribution: add Open VSX publishing support to workflows and documentation. ([#386](https://github.com/Electivus/Apex-Log-Viewer/pull/386)) ([5042e14](https://github.com/Electivus/Apex-Log-Viewer/commit/5042e14))

### Bug Fixes

- API versioning: automatically fall back to each org's max supported Salesforce API version when `sourceApiVersion` is higher, preventing 404 failures in logs and trace-flag calls and surfacing a warning in Output + Logs UI. ([#497](https://github.com/Electivus/Apex-Log-Viewer/pull/497)) ([7c91387](https://github.com/Electivus/Apex-Log-Viewer/commit/7c91387))
- CLI: recover gracefully from an empty persisted org cache. ([#496](https://github.com/Electivus/Apex-Log-Viewer/pull/496)) ([1749cd7](https://github.com/Electivus/Apex-Log-Viewer/commit/1749cd7))
- Workflows: roll back prerelease state when publish fails. ([#416](https://github.com/Electivus/Apex-Log-Viewer/pull/416)) ([4c9771d](https://github.com/Electivus/Apex-Log-Viewer/commit/4c9771d))

### Refactors

- Webview: remove unused components and styles. ([64a3690](https://github.com/Electivus/Apex-Log-Viewer/commit/64a3690))

### Build

- CLI: add npm release workflow for platform packages and wrapper package publishing. ([#459](https://github.com/Electivus/Apex-Log-Viewer/pull/459)) ([4ab71fe](https://github.com/Electivus/Apex-Log-Viewer/commit/4ab71fe))
- Workflows: prevent `vsce` from packaging the workspace root during release packaging. ([#458](https://github.com/Electivus/Apex-Log-Viewer/pull/458)) ([ced9280](https://github.com/Electivus/Apex-Log-Viewer/commit/ced9280))
- Workflows: publish VSIX artifacts to Open VSX when `OVSX_PAT` is configured. ([#386](https://github.com/Electivus/Apex-Log-Viewer/pull/386)) ([5042e14](https://github.com/Electivus/Apex-Log-Viewer/commit/5042e14))
- Dependencies: upgrade runtime/dev dependencies and GitHub Actions versions across the extension toolchain.

### Chores

- Repo hygiene: ignore generated docs artifacts and Rust build output, and remove outdated internal docs files. ([2f2c245](https://github.com/Electivus/Apex-Log-Viewer/commit/2f2c245)) ([7980a78](https://github.com/Electivus/Apex-Log-Viewer/commit/7980a78)) ([05326a5](https://github.com/Electivus/Apex-Log-Viewer/commit/05326a5)) ([a4e82ec](https://github.com/Electivus/Apex-Log-Viewer/commit/a4e82ec))

## [0.20.0](https://github.com/Electivus/Apex-Log-Viewer/compare/v0.18.0...v0.20.0) (2025-10-22)

### Features

- Logs: add an error filter toggle to spotlight entries with error-level log lines. ([#351](https://github.com/Electivus/Apex-Log-Viewer/pull/351)) ([5a03c2c](https://github.com/Electivus/Apex-Log-Viewer/commit/5a03c2c))
- Logs: support in-log navigation controls so search results can jump between matches. ([#350](https://github.com/Electivus/Apex-Log-Viewer/pull/350)) ([dd5203d](https://github.com/Electivus/Apex-Log-Viewer/commit/dd5203d))

## [0.18.0](https://github.com/Electivus/Apex-Log-Viewer/compare/v0.17.0...v0.18.0) (2025-10-16)

### Miscellaneous

- Promote v0.17.0 changes to the stable channel without additional code updates.

## [0.17.0](https://github.com/Electivus/Apex-Log-Viewer/compare/v0.16.0...v0.17.0) (2025-10-15)

### Bug Fixes

- LogsTable: keep the Code Unit column visible so filtered views stay aligned. ([#347](https://github.com/Electivus/Apex-Log-Viewer/pull/347)) ([480c1bb](https://github.com/Electivus/Apex-Log-Viewer/commit/480c1bb087c9871fc836b27cce6210f123f61260))

## [0.14.0](https://github.com/Electivus/Apex-Log-Viewer/compare/v0.12.0...v0.14.0) (2025-10-02)

### Features

- Logs: enable optional full log body search backed by ripgrep, with improved query handling, highlighted matches, and packaging updates for architecture-specific binaries. ([#273](https://github.com/Electivus/Apex-Log-Viewer/pull/273)) ([55b04fd](https://github.com/Electivus/Apex-Log-Viewer/commit/55b04fd))
- Logs: preload log bodies and purge caches to keep filtered results fresh during search workflows. ([#280](https://github.com/Electivus/Apex-Log-Viewer/pull/280)) ([c87e304](https://github.com/Electivus/Apex-Log-Viewer/commit/c87e304))
- Logs: track missing downloads, offer auto-load toggles, and expose manual pagination for filtered tables. ([#292](https://github.com/Electivus/Apex-Log-Viewer/pull/292)) ([68bf881](https://github.com/Electivus/Apex-Log-Viewer/commit/68bf881))
- Orgs: rebuild selection by removing persisted global state, resolving aliases, and honoring project default orgs when picking connections. ([#276](https://github.com/Electivus/Apex-Log-Viewer/pull/276), [#293](https://github.com/Electivus/Apex-Log-Viewer/pull/293)) ([408a1dd](https://github.com/Electivus/Apex-Log-Viewer/commit/408a1dd), [e84ad02](https://github.com/Electivus/Apex-Log-Viewer/commit/e84ad02))
- Logs: detect log IDs from saved file paths to support reopening local log files. ([#295](https://github.com/Electivus/Apex-Log-Viewer/pull/295)) ([233f9d5](https://github.com/Electivus/Apex-Log-Viewer/commit/233f9d5))
- Logs: refine duration formatting for consistent units and add targeted unit tests. ([#298](https://github.com/Electivus/Apex-Log-Viewer/pull/298)) ([ccbec2c](https://github.com/Electivus/Apex-Log-Viewer/commit/ccbec2c))

### Bug Fixes

- Logs: keep header-only loading as the default so full content search remains opt-in. ([#277](https://github.com/Electivus/Apex-Log-Viewer/pull/277)) ([c7c0794](https://github.com/Electivus/Apex-Log-Viewer/commit/c7c0794))
- Logs: ensure load-more uses the latest callback to prevent stale pagination in the table. ([#297](https://github.com/Electivus/Apex-Log-Viewer/pull/297)) ([436de1d](https://github.com/Electivus/Apex-Log-Viewer/commit/436de1d))
- Logs: reuse `ensureLogFile` when launching replay debugging so the viewer opens the freshest copy. ([#283](https://github.com/Electivus/Apex-Log-Viewer/pull/283)) ([05d5119](https://github.com/Electivus/Apex-Log-Viewer/commit/05d5119))
- Config: scope the tail head concurrency setting under the `electivus` namespace for compatibility. ([#294](https://github.com/Electivus/Apex-Log-Viewer/pull/294)) ([87654ef](https://github.com/Electivus/Apex-Log-Viewer/commit/87654ef))
- Orgs: sync the selected org with the list to avoid dangling selections after refresh. ([#282](https://github.com/Electivus/Apex-Log-Viewer/pull/282)) ([efcf1aa](https://github.com/Electivus/Apex-Log-Viewer/commit/efcf1aa))

### Performance

- Extension: stop resetting the Salesforce CLI org cache on activation to reuse cached org listings. ([#291](https://github.com/Electivus/Apex-Log-Viewer/pull/291)) ([80e97c7](https://github.com/Electivus/Apex-Log-Viewer/commit/80e97c7))

### Build

- Workflows: inject `GITHUB_TOKEN` into release and prerelease jobs to unblock publishing. ([#275](https://github.com/Electivus/Apex-Log-Viewer/pull/275)) ([7ae70ca](https://github.com/Electivus/Apex-Log-Viewer/commit/7ae70ca))
- Workflows: streamline release versioning logic and channel determination. ([#278](https://github.com/Electivus/Apex-Log-Viewer/pull/278)) ([e265394](https://github.com/Electivus/Apex-Log-Viewer/commit/e265394))

### Tests

- Coverage: add c8-based coverage reporting and improve cleanup of VS Code test instances. ([#252](https://github.com/Electivus/Apex-Log-Viewer/pull/252)) ([ceac94d](https://github.com/Electivus/Apex-Log-Viewer/commit/ceac94d))
- Webview: add comprehensive unit tests for log and tail components and supporting utilities. ([#255](https://github.com/Electivus/Apex-Log-Viewer/pull/255)) ([04344dc](https://github.com/Electivus/Apex-Log-Viewer/commit/04344dc))

### Chores

- Dependabot: remove grouped update configuration to resume individual dependency alerts. ([#264](https://github.com/Electivus/Apex-Log-Viewer/pull/264)) ([fa80fd0](https://github.com/Electivus/Apex-Log-Viewer/commit/fa80fd0))

## [0.12.0](https://github.com/Electivus/Apex-Log-Viewer/compare/v0.10.0...v0.12.0) (2025-09-20)

### ⚠ BREAKING CHANGES

- Webview: remove the Diagram and Call Tree experiences along with related commands to simplify maintenance. If you need these experimental views back, please open an issue to discuss alternatives. ([#195](https://github.com/Electivus/Apex-Log-Viewer/pull/195)) ([f47b863](https://github.com/Electivus/Apex-Log-Viewer/commit/f47b863))

### Features

- Logs: add a duration column to the Apex Logs view so you can quickly spot longer executions. ([#194](https://github.com/Electivus/Apex-Log-Viewer/pull/194)) ([13ed564](https://github.com/Electivus/Apex-Log-Viewer/commit/13ed564))
- Webview: introduce a shared `LabeledSelect` control and refresh toolbars for consistent filtering UX. ([#196](https://github.com/Electivus/Apex-Log-Viewer/pull/196)) ([f5318cc](https://github.com/Electivus/Apex-Log-Viewer/commit/f5318cc))
- UI: migrate webview components to a new Tailwind-powered design system with updated buttons, inputs, and tables. ([#230](https://github.com/Electivus/Apex-Log-Viewer/pull/230)) ([8b28816](https://github.com/Electivus/Apex-Log-Viewer/commit/8b28816))
- Log Viewer: add a dedicated log detail panel with filters, status bar, and structured entry list. ([#231](https://github.com/Electivus/Apex-Log-Viewer/pull/231)) ([20ddcd1](https://github.com/Electivus/Apex-Log-Viewer/commit/20ddcd1))
- VS Code: add a command and CodeLens to open Apex logs directly in the viewer. ([#237](https://github.com/Electivus/Apex-Log-Viewer/pull/237)) ([38e5c52](https://github.com/Electivus/Apex-Log-Viewer/commit/38e5c52))

### Bug Fixes

- Webview: avoid showing duplicate org entries when the tail view loads. ([#238](https://github.com/Electivus/Apex-Log-Viewer/pull/238)) ([53d518b](https://github.com/Electivus/Apex-Log-Viewer/commit/53d518b))

### Styling

- Webview: align toolbar controls to share a consistent height. ([#249](https://github.com/Electivus/Apex-Log-Viewer/pull/249)) ([9935366](https://github.com/Electivus/Apex-Log-Viewer/commit/9935366))

### Build

- deps-dev: bump @typescript-eslint/eslint-plugin. ([#223](https://github.com/Electivus/Apex-Log-Viewer/pull/223)) ([2bd6752](https://github.com/Electivus/Apex-Log-Viewer/commit/2bd6752))
- deps-dev: bump @types/node from 24.3.1 to 24.5.2. ([#232](https://github.com/Electivus/Apex-Log-Viewer/pull/232)) ([24431a9](https://github.com/Electivus/Apex-Log-Viewer/commit/24431a9))
- deps-dev: bump jsdom from 26.1.0 to 27.0.0. ([#233](https://github.com/Electivus/Apex-Log-Viewer/pull/233)) ([f29ab0f](https://github.com/Electivus/Apex-Log-Viewer/commit/f29ab0f))
- deps-dev: bump react-window from 2.1.0 to 2.1.1. ([#234](https://github.com/Electivus/Apex-Log-Viewer/pull/234)) ([8790fbb](https://github.com/Electivus/Apex-Log-Viewer/commit/8790fbb))
- deps-dev: bump esbuild from 0.25.9 to 0.25.10. ([#236](https://github.com/Electivus/Apex-Log-Viewer/pull/236)) ([ac8d547](https://github.com/Electivus/Apex-Log-Viewer/commit/ac8d547))
- deps-dev: bump tailwindcss from 3.4.17 to 4.1.13. ([#240](https://github.com/Electivus/Apex-Log-Viewer/pull/240)) ([a99104a](https://github.com/Electivus/Apex-Log-Viewer/commit/a99104a))
- deps: bump @salesforce/apex-node in the salesforce-sdk group. ([#245](https://github.com/Electivus/Apex-Log-Viewer/pull/245)) ([6c2c3da](https://github.com/Electivus/Apex-Log-Viewer/commit/6c2c3da))
- deps-dev: bump eslint in the linting-and-formatting group. ([#246](https://github.com/Electivus/Apex-Log-Viewer/pull/246)) ([0127fbb](https://github.com/Electivus/Apex-Log-Viewer/commit/0127fbb))
- deps-dev: bump sharp from 0.34.3 to 0.34.4 in the tooling group. ([#247](https://github.com/Electivus/Apex-Log-Viewer/pull/247)) ([7994558](https://github.com/Electivus/Apex-Log-Viewer/commit/7994558))

### Chores

- Repo: add the Visual Prototype for Apex Log directory to `.gitignore`. ([2596895](https://github.com/Electivus/Apex-Log-Viewer/commit/2596895))
- Dependabot: configure grouped updates for React and VS Code types. ([#244](https://github.com/Electivus/Apex-Log-Viewer/pull/244)) ([47d851c](https://github.com/Electivus/Apex-Log-Viewer/commit/47d851c))
- Dependabot: define update groups across the repo. ([#241](https://github.com/Electivus/Apex-Log-Viewer/pull/241)) ([f20e95d](https://github.com/Electivus/Apex-Log-Viewer/commit/f20e95d))
- CI: restrict workflow permissions to the minimum required. ([#248](https://github.com/Electivus/Apex-Log-Viewer/pull/248)) ([d0962ed](https://github.com/Electivus/Apex-Log-Viewer/commit/d0962ed))
- Dependabot: cap simultaneous npm and GitHub Actions pull requests. ([fa4e2bd](https://github.com/Electivus/Apex-Log-Viewer/commit/fa4e2bd))

## [0.10.0](https://github.com/Electivus/Apex-Log-Viewer/compare/v0.8.0...v0.10.0) (2025-09-12)

### Features

- Call Tree: add Call Tree + Flame Graph for Apex logs ([#190](https://github.com/Electivus/Apex-Log-Viewer/pull/190)) ([b6361fe](https://github.com/Electivus/Apex-Log-Viewer/commit/b6361fe))

### Bug Fixes

- Webview: allow worker-src in CSP to avoid service worker registration error in VS Code webviews ([#193](https://github.com/Electivus/Apex-Log-Viewer/pull/193)) ([cd40b0d](https://github.com/Electivus/Apex-Log-Viewer/commit/cd40b0d))
- Logs: use cursor-based pagination to bypass SOQL OFFSET 2000 ([#192](https://github.com/Electivus/Apex-Log-Viewer/pull/192)) ([d34df8e](https://github.com/Electivus/Apex-Log-Viewer/commit/d34df8e))

### Refactoring

- Provider: extract log services and handlers ([#191](https://github.com/Electivus/Apex-Log-Viewer/pull/191)) ([3565a03](https://github.com/Electivus/Apex-Log-Viewer/commit/3565a03))
- Parser: modularize types, levels, and graph; update imports; add unit tests ([#189](https://github.com/Electivus/Apex-Log-Viewer/pull/189)) ([4d7ac75](https://github.com/Electivus/Apex-Log-Viewer/commit/4d7ac75))

### Build

- deps-dev: bump @typescript-eslint/eslint-plugin ([#182](https://github.com/Electivus/Apex-Log-Viewer/pull/182)) ([c46b53d](https://github.com/Electivus/Apex-Log-Viewer/commit/c46b53d))
- deps-dev: bump react-window from 2.0.2 to 2.1.0 ([#183](https://github.com/Electivus/Apex-Log-Viewer/pull/183)) ([c990fe2](https://github.com/Electivus/Apex-Log-Viewer/commit/c990fe2))
- CI: prerelease tags use v<version> + USER_DEBUG TraceFlag ([#180](https://github.com/Electivus/Apex-Log-Viewer/pull/180)) ([0eceb02](https://github.com/Electivus/Apex-Log-Viewer/commit/0eceb02))

### Tests

- Salesforce: stabilize CLI utils tests ([#184](https://github.com/Electivus/Apex-Log-Viewer/pull/184)) ([a911d6b](https://github.com/Electivus/Apex-Log-Viewer/commit/a911d6b))

## [0.8.0](https://github.com/Electivus/Apex-Log-Viewer/compare/v0.6.2...v0.8.0) (2025-09-08)

### Features

- Telemetry: add coarse performance timings and avoid error message PII ([d291053](https://github.com/Electivus/Apex-Log-Viewer/commit/d291053))

## [0.6.2](https://github.com/Electivus/Apex-Log-Viewer/compare/v0.6.1...v0.6.2) (2025-09-07)

### Features

- CLI: surface command and exit codes in errors ([5732f7e](https://github.com/Electivus/Apex-Log-Viewer/commit/5732f7e))
- Traceflags: cache debug levels ([a1c9f09](https://github.com/Electivus/Apex-Log-Viewer/commit/a1c9f09))
- Webview: add keyboard handlers to log row ([#170](https://github.com/Electivus/Apex-Log-Viewer/pull/170)) ([4fe8de2](https://github.com/Electivus/Apex-Log-Viewer/commit/4fe8de2))
- Logs: add cancellation support to progress operations ([#166](https://github.com/Electivus/Apex-Log-Viewer/pull/166)) ([c5ba2bb](https://github.com/Electivus/Apex-Log-Viewer/commit/c5ba2bb))
- Traceflags: cache current user id ([168fb40](https://github.com/Electivus/Apex-Log-Viewer/commit/168fb40))
- Logs: show progress when listing orgs and refreshing ([760830f](https://github.com/Electivus/Apex-Log-Viewer/commit/760830f))
- Branding: Electivus-prefixed naming; deprecate `sfLogs.*`; remove max limits ([#137](https://github.com/Electivus/Apex-Log-Viewer/pull/137)) ([a7b090a](https://github.com/Electivus/Apex-Log-Viewer/commit/a7b090a))
- CLI cache: persist sf CLI results for 1 day and add reset command ([#132](https://github.com/Electivus/Apex-Log-Viewer/pull/132)) ([99092e1](https://github.com/Electivus/Apex-Log-Viewer/commit/99092e1))

### Bug Fixes

- Tail: retry log fetch on failure ([7871a3b](https://github.com/Electivus/Apex-Log-Viewer/commit/7871a3b))
- Select Org: handle list failures ([047e67e](https://github.com/Electivus/Apex-Log-Viewer/commit/047e67e))
- Clamp logs page size to 200 ([ce834f1](https://github.com/Electivus/Apex-Log-Viewer/commit/ce834f1))
- Webview: guard tail auto-scroll with empty filters ([a9e8f16](https://github.com/Electivus/Apex-Log-Viewer/commit/a9e8f16))
- Tail: clear timers on start failure ([733c789](https://github.com/Electivus/Apex-Log-Viewer/commit/733c789))
- Tail: set running flag before async ops and abort if stopped during setup ([329b134](https://github.com/Electivus/Apex-Log-Viewer/commit/329b134))
- Webview: handle zero-length regex in highlightContent ([78a8c26](https://github.com/Electivus/Apex-Log-Viewer/commit/78a8c26))
- Utils: sync cache key index on deletion ([#135](https://github.com/Electivus/Apex-Log-Viewer/pull/135)) ([e624d50](https://github.com/Electivus/Apex-Log-Viewer/commit/e624d50))
- CLI: purge expired auth cache ([#136](https://github.com/Electivus/Apex-Log-Viewer/pull/136)) ([32c8545](https://github.com/Electivus/Apex-Log-Viewer/commit/32c8545))
- Diagram: prevent recursive panel disposal ([#134](https://github.com/Electivus/Apex-Log-Viewer/pull/134)) ([57d546b](https://github.com/Electivus/Apex-Log-Viewer/commit/57d546b))

### Refactoring

- Centralize error message handling ([ccc2b1c](https://github.com/Electivus/Apex-Log-Viewer/commit/ccc2b1c))
- Telemetry: add safe send helper ([b1d8ace](https://github.com/Electivus/Apex-Log-Viewer/commit/b1d8ace))
- Tail: remove unused polling timer ([2d67844](https://github.com/Electivus/Apex-Log-Viewer/commit/2d67844))

### Build

- Bump actions/setup-node from 4 to 5 ([#152](https://github.com/Electivus/Apex-Log-Viewer/pull/152)) ([d57277f](https://github.com/Electivus/Apex-Log-Viewer/commit/d57277f))
- Bump actions/checkout from 4 to 5 ([#153](https://github.com/Electivus/Apex-Log-Viewer/pull/153)) ([392f0b3](https://github.com/Electivus/Apex-Log-Viewer/commit/392f0b3))
- Bump @types/node from 24.3.0 to 24.3.1 ([#156](https://github.com/Electivus/Apex-Log-Viewer/pull/156)) ([0d923a6](https://github.com/Electivus/Apex-Log-Viewer/commit/0d923a6))
- Bump @salesforce/core from 8.23.0 to 8.23.1 ([#157](https://github.com/Electivus/Apex-Log-Viewer/pull/157)) ([96436c8](https://github.com/Electivus/Apex-Log-Viewer/commit/96436c8))
- Bump @vscode/extension-telemetry from 0.9.9 to 1.0.0 ([#154](https://github.com/Electivus/Apex-Log-Viewer/pull/154)) ([bd859f1](https://github.com/Electivus/Apex-Log-Viewer/commit/bd859f1))
- Bump eslint from 9.34.0 to 9.35.0 ([#155](https://github.com/Electivus/Apex-Log-Viewer/pull/155)) ([48b6dd1](https://github.com/Electivus/Apex-Log-Viewer/commit/48b6dd1))
- Bump @salesforce/apex-node from 8.2.11 to 8.2.13 ([#158](https://github.com/Electivus/Apex-Log-Viewer/pull/158)) ([e5e8841](https://github.com/Electivus/Apex-Log-Viewer/commit/e5e8841))

### Tests

- Add CacheManager unit tests ([7c4dc2d](https://github.com/Electivus/Apex-Log-Viewer/commit/7c4dc2d))
- Logger: ensure showOutput reveals channel ([#167](https://github.com/Electivus/Apex-Log-Viewer/pull/167)) ([3cc64ad](https://github.com/Electivus/Apex-Log-Viewer/commit/3cc64ad))
- Runner: skip SF CLI/Dev Hub on unit and prefer stable VS Code to reuse cache ([#172](https://github.com/Electivus/Apex-Log-Viewer/pull/172)) ([5ee8ca9](https://github.com/Electivus/Apex-Log-Viewer/commit/5ee8ca9))
- Telemetry: verify CLI error reporting ([#133](https://github.com/Electivus/Apex-Log-Viewer/pull/133)) ([f8afb8b](https://github.com/Electivus/Apex-Log-Viewer/commit/f8afb8b))

### Docs/Chores

- Docs: improve AI coding agent instructions ([#171](https://github.com/Electivus/Apex-Log-Viewer/pull/171)) ([12276fa](https://github.com/Electivus/Apex-Log-Viewer/commit/12276fa))
- Logs: warn on log head fetch errors ([eafe94a](https://github.com/Electivus/Apex-Log-Viewer/commit/eafe94a))

## [0.4.0](https://github.com/Electivus/Apex-Log-Viewer/compare/v0.3.1...v0.4.0) (2025-09-01)

### Features

- Add Apex log diagram visualization (no external libs) ([#93](https://github.com/Electivus/Apex-Log-Viewer/pull/93)) ([39290af](https://github.com/Electivus/Apex-Log-Viewer/commit/39290af))
- Tail Apex Logs via Streaming API (/systemTopic/Logging) ([#43](https://github.com/Electivus/Apex-Log-Viewer/pull/43)) ([a55bfa7](https://github.com/Electivus/Apex-Log-Viewer/commit/a55bfa7))
- Tail: virtualized list, configurable buffer, viewport-aware paging ([#72](https://github.com/Electivus/Apex-Log-Viewer/pull/72)) ([dc117d3](https://github.com/Electivus/Apex-Log-Viewer/commit/dc117d3))
- Tail: smart autoscroll and dynamic height ([#73](https://github.com/Electivus/Apex-Log-Viewer/pull/73)) ([3b04179](https://github.com/Electivus/Apex-Log-Viewer/commit/3b04179))
- Cache org list and support forced refresh ([#79](https://github.com/Electivus/Apex-Log-Viewer/pull/79)) ([f425a32](https://github.com/Electivus/Apex-Log-Viewer/commit/f425a32))
- Rename panels to "Apex Logs" and "Apex Logs Tail" ([#49](https://github.com/Electivus/Apex-Log-Viewer/pull/49)) ([494c8c8](https://github.com/Electivus/Apex-Log-Viewer/commit/494c8c8))

### Bug Fixes

- Terminate Salesforce CLI commands after ~30s to prevent hanging ([#90](https://github.com/Electivus/Apex-Log-Viewer/pull/90), [#91](https://github.com/Electivus/Apex-Log-Viewer/pull/91)) ([8b8f40d](https://github.com/Electivus/Apex-Log-Viewer/commit/8b8f40d), [4653686](https://github.com/Electivus/Apex-Log-Viewer/commit/4653686))
- Reset TailService resources on stop ([#75](https://github.com/Electivus/Apex-Log-Viewer/pull/75)) ([01a8496](https://github.com/Electivus/Apex-Log-Viewer/commit/01a8496))
- Stop TailService on webview dispose; allow tail after reopen ([#42](https://github.com/Electivus/Apex-Log-Viewer/pull/42)) ([7f69818](https://github.com/Electivus/Apex-Log-Viewer/commit/7f69818))
- Log ignored errors in catch blocks ([#92](https://github.com/Electivus/Apex-Log-Viewer/pull/92)) ([20e3094](https://github.com/Electivus/Apex-Log-Viewer/commit/20e3094))
- Log failed auth token refresh ([#77](https://github.com/Electivus/Apex-Log-Viewer/pull/77)) ([01c26e5](https://github.com/Electivus/Apex-Log-Viewer/commit/01c26e5))
- Remove duplicate resolving PATH finalizer ([#32](https://github.com/Electivus/Apex-Log-Viewer/pull/32)) ([3e751e1](https://github.com/Electivus/Apex-Log-Viewer/commit/3e751e1))
- Log sendOrgs errors in tail view ([#39](https://github.com/Electivus/Apex-Log-Viewer/pull/39)) ([37035bb](https://github.com/Electivus/Apex-Log-Viewer/commit/37035bb))

### Docs

- Add architecture overview ([#45](https://github.com/Electivus/Apex-Log-Viewer/pull/45)) ([40c543b](https://github.com/Electivus/Apex-Log-Viewer/commit/40c543b))
- Inline usage guide in README ([#44](https://github.com/Electivus/Apex-Log-Viewer/pull/44)) ([007f370](https://github.com/Electivus/Apex-Log-Viewer/commit/007f370))
- Add settings guide ([#46](https://github.com/Electivus/Apex-Log-Viewer/pull/46)) ([3833fae](https://github.com/Electivus/Apex-Log-Viewer/commit/3833fae))

### Build

- Bundle extension runtime with esbuild; exclude node_modules; stub 'bfj' ([#94](https://github.com/Electivus/Apex-Log-Viewer/pull/94)) ([828c53e](https://github.com/Electivus/Apex-Log-Viewer/commit/828c53e))
- Specify Node 20 engine and document requirement ([#85](https://github.com/Electivus/Apex-Log-Viewer/pull/85)) ([6d98c3d](https://github.com/Electivus/Apex-Log-Viewer/commit/6d98c3d))

### Refactoring

- Extract TailService and streaming utilities; typed helpers and module splits ([2233539](https://github.com/Electivus/Apex-Log-Viewer/commit/2233539), [73dab59](https://github.com/Electivus/Apex-Log-Viewer/commit/73dab59), [18c2b03](https://github.com/Electivus/Apex-Log-Viewer/commit/18c2b03), [05e7ad4](https://github.com/Electivus/Apex-Log-Viewer/commit/05e7ad4))

## [0.3.1](https://github.com/Electivus/Apex-Log-Viewer/compare/apex-log-viewer-v0.3.1...apex-log-viewer-v0.3.1) (2025-08-30)

### ⚠ BREAKING CHANGES

- **runner:** harden VS Code tests; docs and CI updates ([#16](https://github.com/Electivus/Apex-Log-Viewer/issues/16))

### Features

- Add loading state handling and new configuration options for Apex Log Viewer ([cc2692f](https://github.com/Electivus/Apex-Log-Viewer/commit/cc2692f28305237ef158f5d355e64c32dd524b91))
- **docs:** document release channels (odd=pre, even=stable)\n\nRelease-As: 0.1.0 ([8fdd722](https://github.com/Electivus/Apex-Log-Viewer/commit/8fdd722102dc8837b007016088b5a19932378ed1))
- Enhance CI workflow to auto-detect release channel and update packaging process for stable and pre-release versions ([d0780f9](https://github.com/Electivus/Apex-Log-Viewer/commit/d0780f94f81b7f65abc0884749db5e51fa0b81ae))
- Implement background warm-up for Apex Replay Debugger and enhance log viewing experience ([141b1e3](https://github.com/Electivus/Apex-Log-Viewer/commit/141b1e392c0aa7bd971d956177be5d84f570ddf0))
- Implement log viewing and tailing features ([896ac6c](https://github.com/Electivus/Apex-Log-Viewer/commit/896ac6c14a2dcf100f9d5201fc90ee43847c9932))
- Refactor publish job in CI workflow to enhance version handling and differentiate between stable and pre-release publishing ([5f3f601](https://github.com/Electivus/Apex-Log-Viewer/commit/5f3f6018d825e7676229aa77743ab6244e69a605))
- **tail:** add 'Somente USER_DEBUG' filter to live output ([#20](https://github.com/Electivus/Apex-Log-Viewer/issues/20)) ([2e6fa1c](https://github.com/Electivus/Apex-Log-Viewer/commit/2e6fa1ced333a3eedef36400f804736a6f753a3a))
- **tail:** reduce polling when window inactive using WindowState API (VS Code 1.90+) ([#14](https://github.com/Electivus/Apex-Log-Viewer/issues/14)) ([9023a88](https://github.com/Electivus/Apex-Log-Viewer/commit/9023a88468357310186dbe7f49a17de3df8da699))

### Bug Fixes

- **ci:** remove .vscodeignore to avoid vsce files conflict ([#18](https://github.com/Electivus/Apex-Log-Viewer/issues/18)) ([2866394](https://github.com/Electivus/Apex-Log-Viewer/commit/28663944890ecddf6c381d54bbc8c04708683b65))
- **tests:** improve extension installation and test execution handling ([8c018fe](https://github.com/Electivus/Apex-Log-Viewer/commit/8c018fee9d95835e814c9b5a1bd46b53f27db0f1))

### Refactoring

- migrate from @vscode/test-cli to @vscode/test-electron; update testing scripts and documentation ([be26aba](https://github.com/Electivus/Apex-Log-Viewer/commit/be26abaf4f0afb4131edf96107ec7fb9fc5e85e2))

### Docs

- **changelog:** reset to generated header (managed by Release Please) ([527f0c2](https://github.com/Electivus/Apex-Log-Viewer/commit/527f0c2e13f348d7107bd61fc7cd84a79920d26a))
- forbid manual edits to CHANGELOG and document automated release flow ([#38](https://github.com/Electivus/Apex-Log-Viewer/issues/38)) ([1e6e365](https://github.com/Electivus/Apex-Log-Viewer/commit/1e6e3651dbdabf43354e0d5c956a9cb7e39c9977))
- **test:** document new test scripts and behaviours ([f87dd23](https://github.com/Electivus/Apex-Log-Viewer/commit/f87dd23cd7197a765005afa8e54c3c173867db56))

### Build

- **vsix:** slim VSIX; externalize README images and split CONTRIBUTING ([#13](https://github.com/Electivus/Apex-Log-Viewer/issues/13)) ([f55306b](https://github.com/Electivus/Apex-Log-Viewer/commit/f55306b1c04160bd704fad9a9b15df7347554253))

### CI

- allow manual packaging via workflow_dispatch (tag_name) ([102f8ae](https://github.com/Electivus/Apex-Log-Viewer/commit/102f8ae381ac964a7288b8a603b1c1e72c79c25e))
- enforce conventional commits and automate releases ([#24](https://github.com/Electivus/Apex-Log-Viewer/issues/24)) ([7a03200](https://github.com/Electivus/Apex-Log-Viewer/commit/7a032009c1a091a4b120b991e73ca9c75811a88a))
- execute unit + integration with npm run test:ci ([21332cc](https://github.com/Electivus/Apex-Log-Viewer/commit/21332cc84db98c404cf93b44bf0c45a49013864a))
- guard against manual CHANGELOG.md edits in PRs ([#39](https://github.com/Electivus/Apex-Log-Viewer/issues/39)) ([c9ed3b1](https://github.com/Electivus/Apex-Log-Viewer/commit/c9ed3b1ba42ceb931bca0feb8e790923fb27d95d))
- nightly 4-part version + release safeguards follow-up ([#20](https://github.com/Electivus/Apex-Log-Viewer/issues/20)) ([260fc7f](https://github.com/Electivus/Apex-Log-Viewer/commit/260fc7f92e0b6dd7460f1f51dfe3191571303248))
- prerelease unique version + release safeguards ([#19](https://github.com/Electivus/Apex-Log-Viewer/issues/19)) ([caebbf5](https://github.com/Electivus/Apex-Log-Viewer/commit/caebbf538110f2873b8aaa0b5564074df9694097))
- **prerelease:** fix YAML (heredoc removal) and export env for Marketplace lookup ([#22](https://github.com/Electivus/Apex-Log-Viewer/issues/22)) ([6a2d462](https://github.com/Electivus/Apex-Log-Viewer/commit/6a2d462277f884de9170d2dffe0d522d2c077b5a))
- **prerelease:** increment patch from Marketplace last pre-release ([#21](https://github.com/Electivus/Apex-Log-Viewer/issues/21)) ([3e89b7f](https://github.com/Electivus/Apex-Log-Viewer/commit/3e89b7ff81bfc7a0501751dba3924a17574dd72f))
- **prerelease:** tag GitHub pre-release as pre-&lt;version&gt;; export env for Marketplace lookup; replace heredoc with inline node -e ([#23](https://github.com/Electivus/Apex-Log-Viewer/issues/23)) ([df32134](https://github.com/Electivus/Apex-Log-Viewer/commit/df32134123f87cff89a7ff7c912699913a448459))
- **release-please:** add concurrency; minimize global permissions; elevate only in job ([383b003](https://github.com/Electivus/Apex-Log-Viewer/commit/383b0036053316f3f522b289c38223394d600a2b))
- **release-please:** add issues: write for labeling ([372db00](https://github.com/Electivus/Apex-Log-Viewer/commit/372db003878aed25ebba746689b560bd9236bca6))
- **release-please:** enable PR creation (remove skip); fix YAML indent ([84ebde4](https://github.com/Electivus/Apex-Log-Viewer/commit/84ebde428de7c72079c8b5ddbd83c4bf91ac4012))
- **release-please:** set workflow-level permissions; skip PR when no PAT to bypass policy ([386e687](https://github.com/Electivus/Apex-Log-Viewer/commit/386e6876b029840e3e5bc1766342657359371b3d))
- **release-please:** switch to googleapis/release-please-action@v4; config/manifest; token fallback; pin by SHA ([#16](https://github.com/Electivus/Apex-Log-Viewer/issues/16)) ([3304f82](https://github.com/Electivus/Apex-Log-Viewer/commit/3304f825b470c0440e374d8a81e885fa5506190c))
- **releases:** also run on release edited events ([6f809c9](https://github.com/Electivus/Apex-Log-Viewer/commit/6f809c93c91416b196c09542483e5ca30f660b50))
- **releases:** auto-set prerelease on published releases ([13adfab](https://github.com/Electivus/Apex-Log-Viewer/commit/13adfabd3164fc2ec423632aaf86b4adfbdf38cb))
- **releases:** auto-toggle GitHub Release prerelease flag in packaging jobs ([0acd783](https://github.com/Electivus/Apex-Log-Viewer/commit/0acd7831d362e54eae1be053bdaf5018b0b82592))
- **releases:** contents: write for package/publish ([4f1999c](https://github.com/Electivus/Apex-Log-Viewer/commit/4f1999c0d41c73130d9865de1d1daaa712a71680))
- **releases:** fix YAML indentation (env should be sibling of with) ([5ef3f45](https://github.com/Electivus/Apex-Log-Viewer/commit/5ef3f45f4eb5732eea1f6fbe40b530124c710635))
- **releases:** make concurrency group safe on non-release events; fix YAML validation on push ([b08d9cd](https://github.com/Electivus/Apex-Log-Viewer/commit/b08d9cdae75bca7c47f19e2a2a0296ebbf440589))
- **releases:** remove redundant release-flags workflow ([40a7084](https://github.com/Electivus/Apex-Log-Viewer/commit/40a7084a9ac02ccf8cf505276339da0550fbbe6a))
- **releases:** set GH_TOKEN for gh cli in package/publish jobs ([de3bb37](https://github.com/Electivus/Apex-Log-Viewer/commit/de3bb3777fec3c771a4f0b53ad6e637c34e57511))
- run packaging on release event and tags ([a2fc375](https://github.com/Electivus/Apex-Log-Viewer/commit/a2fc3753bf99ec19e24583e5ae0f50a957dd4dda))
- switch to tag-based releases + auto changelog; remove Release Please ([#17](https://github.com/Electivus/Apex-Log-Viewer/issues/17)) ([b441b2e](https://github.com/Electivus/Apex-Log-Viewer/commit/b441b2e683f621a5ea4850517b1f92623d3b6ad5))

### Tests

- run unit/integration via scoped config; fail on zero tests ([bd6e4f6](https://github.com/Electivus/Apex-Log-Viewer/commit/bd6e4f658954761528def709b68c855d1fc88de8))
- **runner:** harden VS Code tests; docs and CI updates ([#16](https://github.com/Electivus/Apex-Log-Viewer/issues/16)) ([c4f92b9](https://github.com/Electivus/Apex-Log-Viewer/commit/c4f92b92dabc9a447a55f95b29dbc5214617d4d6))

### Chores

- migrate to numeric pre-release scheme (odd minor) ([ad2c6a0](https://github.com/Electivus/Apex-Log-Viewer/commit/ad2c6a0d579a2743f192e2554d6dcede960a00fb))
- start pre-release 0.3.1 ([557efc3](https://github.com/Electivus/Apex-Log-Viewer/commit/557efc3ea9fef86617c0bd6edcab965aad8b3b8a))
- trigger release 0.2.1 ([7848c62](https://github.com/Electivus/Apex-Log-Viewer/commit/7848c62f2a2e5a2c7ba189b73077150cd31498fc))

## [0.3.1](https://github.com/Electivus/Apex-Log-Viewer/compare/v0.2.1...v0.3.1) (2025-08-30)

### Miscellaneous Chores

- start pre-release 0.3.1 ([557efc3](https://github.com/Electivus/Apex-Log-Viewer/commit/557efc3ea9fef86617c0bd6edcab965aad8b3b8a))

## [0.2.1](https://github.com/Electivus/Apex-Log-Viewer/compare/v0.2.0...v0.2.1) (2025-08-30)

### Miscellaneous Chores

- trigger release 0.2.1 ([7848c62](https://github.com/Electivus/Apex-Log-Viewer/commit/7848c62f2a2e5a2c7ba189b73077150cd31498fc))

## Changelog

This file is maintained manually. Keep entries concise and follow Semantic Versioning.
