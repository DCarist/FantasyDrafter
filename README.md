# 🏈 D.R.A.G.O. Fantasy Assistant

> **The Draft Research Assistant & Gameday Optimizer - D.R.A.G.O.**

DRAGO is a fast, responsive fantasy football draft board designed for live drafts, mock drafts, and dynasty startups. It features real-time draft synchronization with **ESPN** and **Sleeper**, dynamic Value Over Replacement Player (VORP) calculation, positional scarcity tracking, pick trading, and customizable roster configurations (Superflex, PPR, 3RR, and custom bench depths).

---

## ✨ Key Features

### 📋 Live Interactive Draft Board & Strategy Suite
- **Full Visual Grid Matrix**: Sleeper/ESPN-style interactive draft board with 2-axis sticky scrolling, custom team names, round/pick indicators, personal pick badges, and on-the-clock pulse animation.
- **Normal & Compact Densities**: Toggle between detailed view and compact view optimized for high-resolution screens and large draft sizes.
- **Position & Team Highlighting**: One-click filters to highlight specific positions (`QB`, `RB`, `WR`, `TE`, `K`, `D/ST`) or your team picks across the board.
- **Draft Order Formats**: Full support for **3rd-Round Reversal (3RR)** and **Standard Snake** drafting.
- **Pick Trading & Ownership**: Trade individual draft picks between teams with automatic matrix recalculation, trade tags (`via Team X`), and accurate next-turn countdowns.
- **Dynamic Roster Allocation**: Live starter slots calculation (`QB`, `RB`, `WR`, `TE`, `FLEX`, `Superflex`, `K`, `DST`) with automatic spillover into bench slots.
- **Pre-Drafted Keepers**: In-place keeper assignment across rounds/slots with custom keeper limits, lock icons, position-colored pending keeper cards, and draft order retention.
- **Unlisted Player Resolution**: Seamlessly record and track custom/unlisted players without breaking consensus ranking data.
- **Support for Keepers**: Easily add/modify delete keepers for leagues that have keeper rules. Full support for draft modification after keeper addition.

### 🗂️ Multi-League Profiles & Quick Switching
- **Isolated Draft Workspaces**: Maintain multiple distinct league drafts (e.g. dynasty startup, work redraft, friends keeper league) simultaneously without cross-contaminating draft logs or settings.
- **Active League Toolbar**: Seamlessly switch between saved leagues with a single dropdown click right inside the "⚙️ League Setup" modal.
- **One-Click Duplication & Creation**: "+ New League" initializes fresh defaults, while "📋 Duplicate League" copies all rules and roster slots from your active league with a clean draft board.
- **Guardrails & Unsaved Changes Warning**: Prompts before switching if you have uncommitted setup edits; prevents deleting the last remaining league.
- **Full JSON Backup & Restore**: Export individual league configurations or all leagues into a multi-league `.json` archive, and restore from backups anytime.

### 🎯 Live Team-Centric Strategy Radar
- **Proximity Counter**: Real-time distance to your next draft turn (e.g. `⏳ 5 Picks Until Your Turn · Pick #28 (3.08)`), switching to an active on-the-clock banner on your pick.
- **Opponent Threat Timeline**: Chronological strip detailing upcoming opponent picks between turns and predicting what starting spots they urgently need with position-colored badges.
- **Position Run Danger Alerts**: Aggregate risk badges flagging when multiple upcoming opponents need the same starting position (e.g. `🚨 High QB Run Risk`).
- **Context-Aware K & D/ST Suppression**: Suppresses kicker and defense noise in early/mid rounds so users and opponents focus on offensive skill starters and depth first.
- **Tailored Target Suggestions**: Recommends top available value players from the pool that directly solve your most critical starting lineup needs.

### 🏆 Post-Draft Assessment & League Power Rankings
- **Automatic Completion Trigger**: Auto-opens the Draft Board modal directly to the League Value tab upon completion of the final draft pick.
- **"My Team" Final Report Card**: Overall letter grade (`A+` to `D`), league rank (`#2 of 10`), total value score, starter points, and net ADP value surplus.
- **Draft Superlatives & Awards**: Projected League Champion, Steal of the Draft, Biggest Reach, and Best Positional Unit Rooms (`QB`, `RB`, `WR`, `TE`).
- **Sortable Power Rankings Table**: Sortable by rank, score, starter points, and individual positions, featuring expandable team roster drawers.

### ⚡ Automated Live Draft Sync
- **📺 ESPN Live Sync (Chrome / Edge Extension)**:
  - Manifest V3 extension located in [`extensions/espn-sync`](extensions/espn-sync).
  - Automatically monitors live and mock ESPN draft rooms with 0 clicks required during the draft.
  - Automatically detects league size (8–16 teams), team names in slot order, and user draft position across all draft room tabs (Board, Players, Pick History).
  - Handles commissioner pick rollbacks, auto-pick events, and real-time snapshot reconciliation.
- **🏈 Sleeper API Sync**:
  - Direct 2-second live polling by Sleeper Draft ID or League URL.
  - One-click import of league settings, user slot matching, and pick history.
- **🔔 Turn Alerts & Cues**:
  - Auditory chime synthesized via Web Audio API when your team is on the clock.
  - Pulsing green visual indicator on header countdown and draft board.

### 📈 Positional Tiers & Scarcity Cliff Detection
- **1D Natural Breaks (Fisher-Jenks) Clustering**: Calculates mathematical tiers per position based on natural statistical cliffs in composite player draft scores, guaranteeing strict monotonicity ($T_1 \le T_2 \le \dots$).
- **Dedicated POS TIER Column**: High-contrast, harmonized dark-text green-to-red gradient pills (`T1` to `T6+`) matching the visual style of position badges.
- **Pre-Computed & Stable Tiers**: Positional tiers (`posTier`) and overall board tiers (`overallTier`) remain invariant when players are drafted or hidden.
- **Ranking Cache**: Pool and watchlist rendering reuse scored, tiered rows until the player pool, UTC valuation day, league type, QB format, scoring, blend, or TE premium changes. Search, sort, and position filters do not rescore; each pool render computes current scarcity once, so picks and undo still update availability.
- **Impending Cliff Scarcity Alerts**: Badges flag critical drop-offs in real time (`⚡ Last in T1`, `⚠️ 2 left in T2`) when available tier players dwindle.

### ⭐ Interactive Watchlist & Priority Drag-and-Drop
- **Two-Way Drag-and-Drop Reordering**: Rearrange player priority on the fly via fluid native HTML5 drag-and-drop in both the left sidebar Watchlist panel and the main draft board table.
- **Expanded Hit Target**: Generous ~28x28px clickable star button area with hover feedback and strict click event isolation, preventing accidental player modal popups.
- **Watchlist Priority Sorting**: Dedicated "Watchlist priority" sorting option in the table sort dropdown with automatic sync when switching to the `★ WATCH` tab.

### 🏈 NFL Injury Tracking & 32-Team Depth Charts
- **Live NFL Injury Reports**: ESPN's injury feed is supplemented by bounded team-roster fetches, including roster-only injured-reserve records. Canonical statuses (`OUT`, `IR`, `QUESTIONABLE`, `DOUBTFUL`, `PUP`, `SUSPENDED`, `PROBABLE`) are shared across ingestion and valuation. Unknown detailed injury records do not hide recognized generic Out/IR status or let generic Active imply recovery. Omissions, failed requests, and offline rankings rebuilds retain last-known status.
- **Roster & Board Injury Badges**: Canonical status tags appear in table rows, roster slots, dossier depth charts, and player injury drawers; diagnosis and estimated return dates remain available in tooltips.
- **Season- & Duration-aware Ratings**: Future calendar return dates estimate remaining weeks. Redraft ratings apply lighter discounts for near-term returns and heavy penalties for out-for-season absences; dynasty ratings apply modest attenuation. Without a usable future date, `OUT`/`SUSPENDED` assume one week and `IR`/`PUP` four weeks. `QUESTIONABLE` and `DOUBTFUL` apply 2% and 4% redraft penalties, respectively. These are rating heuristics, not medical forecasts; original source ranks remain unchanged, and rating explanations show the applied discount (including `Out for season`).
- **32-Team ESPN Depth Charts**: Real-time positional depth chart strings (e.g. `RB1 · Starter`, `WR2 · Slot`) embedded directly into player profile cards.

### In-Season Manager Correctness
- **Injury confidence**: Current feed status (including explicit recovery) takes precedence over recognized player-dataset injuries observed on the current UTC day. Per-record observation dates prevent a partial refresh from making retained injuries look current; an explicitly unknown observation date remains unconfirmed. Recognized roster status, including healthy, overrides stale dataset status; absent or unknown roster status does not erase a known injury.
- **Positional rooms and trade matches**: QB/RB/WR/TE percentiles compare each team's room total against league team totals, with bench players contributing 50% to their room. Composite power scoring remains 70% starters and 30% full bench value; complementary trade recommendations retain power-ranking order and a four-match cap.
- **Separate manager watchlist**: Dossier stars and waiver notes use the manager API and canonical player-name keys, without changing draft watchlists or picks. Recognized legacy compact keys migrate only when attribution is unambiguous and no canonical note would be overwritten; unresolved entries are preserved.
- **Latest waiver request wins**: Filter changes invalidate older requests immediately, including during search debounce. Only the current request can publish rows or persist its response; stale completions cannot restore focus after a view change. Current searches preserve focus and caret selection without reclaiming focus from another control.
- **News and league ownership**: Only the latest news filter/page request publishes articles, metadata, errors, or its cached response. Team and Rankings entry bootstraps league metadata when none is selected or a restored active ID is absent from cached leagues. Rankings fallback belongs to its league; switching leagues cannot display another league's rows, and deletion reconciles the saved active selection before reload.
- **Shared modal ownership**: Selecting a dossier, opening a waiver note, or closing the player overlay supersedes older work. Delayed dossier, summary, watchlist, and note-save completions cannot replace or close a newer surface. Successful league imports, deletions, roster mutations, and partial news ingestion invalidate dossiers and reject late results.
- **Portfolio-wide dossiers**: GET `/api/manager/player/details?name=...` and POST `/api/manager/player/details` with `{"name":"..."}` return ownership, opponent rosters, and waiver availability across verified current-season leagues, regardless of the active league. Master metadata uses the first normalized-name match; Sleeper dossier metadata matches only `full_name`. Duplicate master identities suppress ambiguous legacy-news fallback, and dataset or Sleeper cache replacement refreshes the indexes.
- **Completion-current sync refresh**: Successful roster sync refreshes the league selector/status metadata and only the view displayed when synchronization completes. Hidden snapshots remain available offline; each manager view re-reads its data on entry instead of treating cached rows as current. Failed sync retains the prior data and reports the error.
- **Owned pending and optimistic transitions**: News refresh exposes pending feedback and disables duplicate actions before completing with a final notice. Manager watchlist stars render optimistically, then reconcile the server acknowledgement without changing the draft watchlist.
- **Waiver preparation and selection**: Each request prepares league-local ownership, handcuff targets, and uncovered starter byes once. Waivers sort by injury-adjusted rating before source rank; needs-only searches prioritize need matches. Positive limits use bounded top-k selection with stable player-pool ties. Unavailable players retain stash value but do not receive immediate replacement, upgrade, or handcuff tags; the **Hide IR / OUT** toggle filters out `OUT`, `IR`, `PUP`, and `SUSPENDED` players both client-side and via `hide_unavailable=true` on `/api/manager/waivers`. Empty explicit waiver snapshots still fall back to roster ownership, including taxi and IR.
- **Prepared news matching**: Each refresh prepares owned-player name patterns once and reuses them across both news providers. Ambiguous normalized names remain excluded; full-name boundaries, suffix variants, defense context, and injury-before-breaking classification are preserved. Repeated provider GUIDs remain idempotent, and revised stories remove stale player associations.
- **Dataset and NFL refresh lifecycle**: Concurrent authorized POST data refresh requests share one rankings updater and NFL synchronization operation; GET and HEAD never start refresh work. Successful rankings completion invalidates the manager's dataset generation even if NFL synchronization is incomplete. In-flight older loads cannot republish stale metadata. NFL refresh backfills regular-season Weeks 1 through the current week, including available Thursday games; only confirmed appearances count as games played. Failed or unpublished weekly feeds retain last-good logs, never fabricated games.
- **Manual draft ownership**: Draft imports use the actual saved snake/3RR pick order, traded-pick owners, keepers, custom players, and identity snapshots. Reused player-pool indexes do not merge different players across leagues. Saving provider-league settings does not import a local draft or automatically resync provider rosters.
- **Weekly advice and scoring**: Explicit schedule BYEs are recognized; unavailable schedule rows are not treated as BYEs. Locked injured starters retain warnings without impossible bench-swap advice. Explicit Sleeper defense settings reuse standard projected totals only when the complete defensive rules match the standard profile; partial or changed rules never borrow those totals. Custom defense scoring uses matching projected components, including forced fumbles, special teams, linear points/yards allowed, and ESPN interception/fumble-return TD subtypes. Scoring bands require explicit projected probabilities, never a bucket inferred from average points/yards allowed; for ESPN leagues using ESPN's points/yards-allowed bands, Team View uses ESPN's own league-scored weekly D/ST projections (`statSourceId=1`, `statSplitTypeId=1`) captured during sync or fetched on demand with 30-minute caching, abstaining cleanly when unavailable. Team View identifies the defense and missing input, invalid value, or unsupported rule without suppressing valid advice for other players. Missing projections remain unavailable, while explicit zero totals and kicker weights stay zero. Format detection respects positive slot counts and native Sleeper dynasty metadata.
- **Setup and backup preservation**: New provider-linked workspaces initialize from native Sleeper/ESPN roster and scoring rules. Explicit league links take precedence over names; opening or cancelling existing setup preserves newer local rules rather than overwriting them with a manager snapshot. Save and Refresh Data share setup capture, including blank QB inputs as zero, retaining provider IDs, season, and nonempty credential edits across reload without importing rosters during refresh. Sleeper polls and explicit imports reject stale completions after a context change; a newer import supersedes an older invocation even for the same draft ID. Single-league backups reconcile pick, keeper, watchlist, and queue identities from saved snapshots before persistence, so reordered player pools do not retarget numeric IDs.
- **Recommendation preparation**: Live strategy computes each candidate's canonical format/injury rating once per analysis and reuses it across recommendation lists, preserving stable ties without retaining stale scores between analyses.
- **Portfolio database preparation**: Owned-player reads batch each league's latest snapshot in one read transaction. Unchanged raw rows reuse bounded preparation; ownership, snapshot, dataset, and Sleeper identity changes invalidate it, and external database writes are detected without relying on timestamps alone. League status counts use a direct count; full league summaries and dossier depth/portfolio reads are batched.
- **News name filtering**: Existing databases migrate normalized display names in place. Name and impact predicates run before SQL limits, with timestamp/ID ordering preserved across large target sets. Portfolio news still uses canonical player identities.
- **Projection cache concurrency**: Transport runs outside the cache mutex. Same-source requests share in-flight results; successful snapshots retain a 30-minute TTL and transient unavailable results are reused for 60 seconds. Clearing the cache rejects older publications; one league's season mismatch does not poison another league's transport data.
- **Bounded network work**: Portfolio league fetches overlap with at most four workers, then persist serially in input order. CBS/ESPN feeds fetch concurrently and process in provider order. Required rankings sources fetch concurrently before parsing/merging; depth-chart fetches use four workers with shared 0.08-second start reservations and existing per-team fallback.
- **HTTP cache policy**: API responses use `Cache-Control: no-store`. Static HTML, scripts, styles, and generated player data use `no-cache` with Last-Modified revalidation, including fixed-version query URLs; they are not given a long fresh lifetime.
- **Lazy manager styling**: Navigation, draft controls, shared badges, and direct player-modal styles load initially. Manager-only styles load on first manager or dossier/note entry from the relative `css/manager-views.css` path, including local-file use. Views and modals wait for stylesheet readiness; abandoned entries cannot reveal stale surfaces, and a failed load is reported and can be retried.

### ⚙️ League Formats & Dynamic Data Pipeline
- **League Type Setting**: Tailor composite draft scores and ranking blends specifically for **Dynasty** vs. **Redraft** formats in League Setup.
- **In-App On-Demand Refresh**: One-click **🔄 Refresh Data Now** in League Setup updates consensus rankings, depth charts, injury reports, NFL schedules, and player game logs. Full success reloads the app; partial NFL failure leaves a warning and retry control while retaining successfully updated data. League roster Sync remains separate.
- **Automated Data Fetchers in `scripts/`**:
  - `scripts/update_rankings.py`: Multi-source consensus rankings aggregator.
  - `scripts/fetch_depth_charts.py`: 32-team ESPN depth charts extractor.
  - `scripts/fetch_injuries.py`: ESPN NFL injury report extractor.
  - `scripts/merge_data.py`: Data merger and normalization engine.
  - `scripts/names_util.py`: Shared punctuation/suffix normalization for injury, depth-chart, merge, and extras ingestion. Manager identity rules and updater defense canonicalization remain separate.
  - `scripts/patch_extras.py`: Metadata, bye weeks, and stat projection patcher.

---

## 🚀 Quick Start

### Prerequisites
- **Python 3.8+** (for local relay server and rankings updater)
- **Node.js 18+** (for running the automated test suite)
- Google Chrome or Microsoft Edge (for ESPN Live Sync extension)

### 1. Launch D.R.A.G.O.
You can launch the app using any of the convenient 1-click launchers:

#### Windows 1-Click Launchers
Double-click `start.bat` or run:
```powershell
.\start.ps1
```

#### npm / Command Line
```bash
# Start server and auto-launch browser at http://127.0.0.1:8517
npm start

# Or start headless without auto-launching browser
npm run start:headless
```

### Player News sync and server restarts

Player News reads your selected teams' rosters across synced leagues. **Sync All Rosters & News** refreshes those rosters and the shared news feeds; the page reports included/excluded leagues, source outcomes, and the last successful feed update. An empty list means no matching headlines were found in the available feeds, not that the players have no news.

After updating `server.py`, stop the running D.R.A.G.O. server and restart it using the launcher above, then reload the page. Browser JavaScript can update from disk while an older Python process continues serving outdated API routes. If Player News says the server does not support news sync, restart the existing server rather than clearing the database or repeatedly clicking Sync. A second launch on the same port should report that the port is occupied; it does not replace the running process.

News-sync request IDs and league/feed outcomes appear in the server terminal and `logs/last-run.log`. Port-conflict errors appear in the terminal and must not overwrite the running server's log. Don't include league credentials or private tokens when sharing diagnostics.

### Private manager data and credentials

Use the in-season manager through the local server (`http://127.0.0.1:8517` or the matching localhost URL). Private manager reads and mutations require same-origin loopback access; the intentionally public ESPN draft relay remains separate. The non-relay `/api/data/refresh` endpoint also requires same-origin loopback access and accepts POST only; GET/HEAD return 405 without refreshing data. Static delivery allows application assets and the ESPN cookie instructions, not databases, sidecars, repository configuration, source tooling, or directory listings.

Saved ESPN credentials stay in server-side league settings and are stripped from manager responses. Leave credential inputs blank to retain the server's saved values; enter a nonempty value to replace them. Settings-only edits preserve existing provider rosters, remote IDs, and omitted configuration. TLS certificate failures are reported instead of retrying with verification disabled.

---

## 🔌 Setting Up ESPN Live Sync

1. Open `chrome://extensions` (or `edge://extensions`) in your browser.
2. Toggle on **Developer mode** in the top-right corner.
3. Click **Load unpacked** and select the [`extensions/espn-sync`](extensions/espn-sync) folder in this repository.
4. Open your ESPN Draft Room. The sync pill (**`⚡ D.R.A.G.O.: Connected & Synced`**) will appear in the top-left corner of the window.
5. D.R.A.G.O. will automatically detect your league teams, draft slot, and stream all picks in real time.

---

## 🛠️ Project Structure

```
FantasyDrafter/
├── draft-board.html                # Main single-page draft board application
├── server.py                       # Python HTTP relay, SSE streaming, and sync server
├── draft-logic.js                  # Pure core draft calculations, snake/3RR, roster slots & analytics
├── test-draft-logic.mjs            # Baseline unit test suite
├── test-runner.mjs                 # Parallel test discovery with deterministic suite reporting
│
├── js/                             # Client-side modular UI and sync components
│   ├── draft-state.js              # State store, schema normalization, and persistence
│   ├── draft-ui.js                 # DOM rendering, modals, roster tables, and draft board matrix
│   ├── draft-sync-client.js        # SSE stream listener, Sleeper polling, and ESPN bridge
│   ├── draft-audio.js              # Turn chime audio synthesizer
│   └── app.js                      # Event binding and global keyboard shortcuts
│
├── css/                            # Application styling and dark-theme tokens
│   ├── draft-board.css             # Eager theme, navigation, draft and shared modal styles
│   └── manager-views.css           # Manager-only styles loaded on first manager/modal entry
│
├── extensions/                     # Browser extensions
│   └── espn-sync/                  # ESPN Live Sync Manifest V3 Chrome/Edge extension
│       ├── manifest.json
│       ├── background.js           # Background service worker (PNA loopback relay)
│       └── content-script.js       # Live DOM observer and pick parser
│
├── tests/                          # Feature, integration, and test-infrastructure suites
│   ├── *.test.mjs                  # Automatically discovered by the test runner
│   ├── test-helper.mjs             # Shared assertions and suite reporting
│   └── test-helper.test.mjs        # Assertion helper regression checks
├── scripts/                        # Automated data pipelines and fetchers
│   ├── espn_client.py              # Resilient ESPN API client (anti-403 & native curl transport)
│   ├── update_rankings.py          # Master consensus rankings updater
│   ├── fetch_depth_charts.py       # 32-team ESPN depth charts fetcher
│   ├── fetch_injuries.py           # ESPN NFL injury reports fetcher
│   ├── merge_data.py               # Dataset merger and normalization
│   └── patch_extras.py             # Schedules, byes, and projections patcher
│
├── start.bat                       # Windows Batch 1-click launcher
├── start.ps1                       # Windows PowerShell 1-click launcher
└── package.json                    # Project configuration and npm scripts
```

---

## 🧪 Testing

D.R.A.G.O.'s automated suites cover draft order and scoring, browser state and rendering, platform synchronization, the in-season manager, data ingestion, and HTTP behavior. Tests should assert observable behavior using deterministic fixtures and isolated temporary databases; external APIs are mocked rather than called from the suite.

Run every suite with `npm test`. Successful suites print one summary line; failures include assertion details. Set `TEST_VERBOSE=1` to print each passing assertion while debugging.

JSON-producing Python fixtures use `runPythonJson` from `tests/test-helper.mjs`. It runs `python -` from the repository root, merges fixture environment variables, and reports stdout, stderr, exit status, and launch errors. Set `TEST_PYTHON_EXECUTABLE` or pass an explicit `executable` option to select an interpreter; `cwd` can override the working directory. `createTempFixture` supplies a unique temporary directory and idempotent cleanup owned by each suite's `finally` block. Compatible seed/history and feed/matcher scenarios share an interpreter; fixed-clock and cache-sensitive scenarios remain isolated. Asynchronous refresh tests use dispatch/response barriers rather than elapsed-time sleeps.

---

## 🔍 Code Quality & Tooling

Code quality is enforced across all language types using dedicated, fast modern tooling:
- **JS / HTML / CSS**: [Biome](https://biomejs.dev/) for formatting and linting
- **Python**: [Ruff](https://astral.sh/ruff) (linter and formatter) & [Ty](https://github.com/astral-sh/ty) (type checker) via `uv`

### Consolidated Quality Runner
Run all quality tools across the entire project in one step:
```bash
npm run check
# Or native PowerShell:
.\scripts\check-quality.ps1
```

To auto-format and fix autofixable linting issues:
```bash
npm run check -- --fix
# Or:
.\scripts\check-quality.ps1 -Fix
```

### Independent Tool Execution
Each tool can also be run independently as needed by developers or AI agents:
```bash
# Biome (JS, HTML, CSS)
npm run check:biome      # Biome format & lint check
npm run lint:biome       # Biome lint check only
npm run format:biome     # Biome auto-format

# Python (Ruff + Ty)
npm run check:py         # Ruff lint + format check + Ty type check
npm run check:ruff       # Ruff lint check
npm run format:ruff      # Ruff format check
npm run format:ruff:fix  # Ruff auto-format
npm run check:ty         # Ty type check
```


---

## 🔄 Updating Rankings Data

To fetch the latest consensus rankings, 32-team depth charts, injury reports, and available regular-season NFL game logs:
- **In-App:** Open **League Setup** and click **🔄 Refresh Data Now**. This also refreshes NFL schedules and the SQLite game-log store, including the partially completed current week. Missing current-week stats are reported as awaiting publication; failed feeds retain cached logs and expose a retry warning.
- **On server startup:** NFL state and current-week game logs refresh even when rankings are fresh. Successful schedule snapshots are reused for 24 hours; completed historical weeks are rechecked after seven days, with a mandatory completed-week refresh after rollover. Cold identity metadata is bootstrapped once across concurrent callers. The NFL worker gets at most two foreground seconds, then continues in the background while the app becomes available; completion or failure appears in the server log. Reload a dossier opened before background completion to obtain its updated snapshot. Rankings, depth charts, and injuries retain their age-based update policy (`--max-age`, default 2 days; `--update` forces that pipeline). `--skip-update` / `--no-update` skips both startup paths.
- **NFL schedules/logs only:** `python scripts/in_season_manager.py --sync-nfl` (requires matching current regular-season provider state; exits nonzero on incomplete refresh).
- **Unavailable NFL data:** Missing identity metadata, unresolved participants, incomplete historical participation (including missing `gp`), and failed or malformed feeds report incomplete refreshes without erasing last-good logs or granting historical freshness. Missing schedule weeks retain cached matchups; cold missing entries show unavailable information rather than invented results, odds, or bye weeks. Recovered authoritative schedules repair stored matchup fields and defensive aggregates locally without refetching already-fresh historical player statistics.
- **Rankings/depth/injuries only:** `npm run update` or `python scripts/update_rankings.py`.

The rankings updater writes `players-data.js` and `players-data.json` while preserving custom adjustments; it does not refresh SQLite game logs. Populated dossiers read locally stored logs, so use the in-app refresh or NFL command for fresh statistics. A bye or missed game does not count toward games played. Back up the SQLite database before an initial catch-up refresh.

---

## 📄 License

MIT License. See [LICENSE](LICENSE) for details.

