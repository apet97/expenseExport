# Evidence ledger

Evidence date: 2026-08-09

Environment: Clockify developer environment

Scope: foundation and pre-data-layer gates

This file contains sanitized results. It contains no credentials, tokens, entity identifiers,
personal data, or temporary tunnel address.

## Foundation

### E1 — Exact dependency and build baseline

- EVIDENCE: The pinned package set installed under Node.js 22.23.1. Runtime imports loaded,
  `better-sqlite3` opened a database, and `npm audit` reported zero vulnerabilities.
- INFERENCE: The reviewed versions can support the planned implementation on the tested Node.js
  release.
- RISK: This does not prove later product code or another Node.js release.

### E2 — Manifest and lifecycle

- EVIDENCE: The served manifest used schema 1.5, Standard, two admin-only components, three
  lifecycle events, and exactly the five reviewed read scopes. A developer workspace installed
  and uninstalled it. The install handler stored an encrypted payload. The delete handler removed
  the row.
- INFERENCE: The skeleton and lifecycle contract work in the developer environment.
- RISK: A production installation is not proved.

## Gate results

### G1 — S1 iframe download: resolved

- EVIDENCE: The real Clockify iframe requested the authenticated direct PDF route with HTTP 200.
  The browser downloaded a valid one-page PDF. Text extraction found the expected proof text.
  No CSP violation appeared in the console or network log. The console contained one unrelated
  Clockify 404 and the browser's existing iframe sandbox warning.
- EVIDENCE: The conditional single-use ticket route also returned HTTP 200 and downloaded a valid
  one-page PDF.
- INFERENCE: Use authenticated `fetch`, a blob object URL, and an anchor with `download`. The
  ticket design is unnecessary.
- RESULT: The direct path is selected. All ticket and spike routes were removed.

### G2 — S2 installation-token authorization and shape: resolved

- EVIDENCE: With the exact five-scope manifest, the installation token completed workspace and
  user reads, all three approval-status reads, hydrated time-entry reads, hydrated expense reads,
  and receipt download. Both time-entry and expense samples were nonempty.
- EVIDENCE: Referenced time-entry project and task objects were hydrated. Rate currency was
  present. Expense project and category objects were hydrated. The expense date was parseable.
  A workspace default currency was present. Receipt bytes were nonempty.
- INFERENCE: The initial five scopes and current SDK response shapes are sufficient for the
  planned data layer in the tested developer workspace.
- RISK: This is one developer workspace. Production and cross-workspace behavior remain unproved.

### G3 — Money and expense-currency UI comparison: source rule resolved

- EVIDENCE: For one nonzero exact approved range, approval duration totals and the nonzero Amount
  and zero Cost scalar comparison values matched Clockify's detail UI. The UI currency label also
  matched the workspace default, but the approval API scalar has no currency field.
- EVIDENCE: For one temporary receipt expense, the API total, Clockify UI total, and workspace
  default-currency label matched.
- INFERENCE: Approval scalar money stays comparison-only. The workspace default currency is the
  correct label for expense totals in the tested workspace.
- RISK: The finished product must still compare its computed rate-currency totals and both final
  PDFs with Clockify. No product PDF exists in this foundation pass.

## Cleanup proof

- The temporary receipt expense was deleted through the Clockify UI.
- A post-delete installation-token read returned zero expenses.
- The temporary project was archived, deleted, and absent from an exact-name UI search.
- The add-on was uninstalled. The sidebar and workspace add-on entry were absent.
- The delete lifecycle handler ran and the local installation table contained zero rows.

## Final local verification

- `npm run typecheck`: passed.
- `npm test`: four test files and six tests passed.
- `npm run build`: passed after deleting the prior generated output; no spike artifact remained.
- `npm audit --audit-level=high`: zero vulnerabilities.
- Gitleaks 8.30.1 directory scans: no finding in the app or planning folder.
- Temporary servers and the browser proxy were stopped. The test port and proxy port had no
  listener.

## Coverage

| Surface | Coverage | Missing proof |
|---|---|---|
| Config and encryption key handling | REVIEWED | Production key operations. |
| Manifest and lifecycle | REVIEWED | Production installation. |
| Installation store | REVIEWED | Backup and restore exercise. |
| Component shell and CSP | REVIEWED | Final product controls. |
| Direct iframe download mechanism | REVIEWED | Final product PDF route. |
| Installation-token read matrix | REVIEWED | More workspaces and production. |
| Money and expense label source rule | PARTIALLY REVIEWED | Final computed product PDFs. |
| Data layer | NOT REVIEWED | Not implemented. |
| PDF renderer | NOT REVIEWED | Not implemented. |
| Export API and UI | NOT REVIEWED | Not implemented. |

## Uncertainty statement

The foundation gates passed in one Clockify developer workspace. The evidence does not prove a
finished add-on, a production installation, non-admin denial in a live workspace, multi-workspace
behavior, deployment persistence, or final PDF output. These claims remain gated by the later
implementation passes.

## SDK adoption checkpoint — 2026-08-10

### Commands and results

- EVIDENCE: Under Node.js 22.23.1, the registry reported `@apet97/clockify-addon-sdk` latest and
  exact `1.3.0`, and `clockify-sdk-ts-115` latest and exact `5.0.0`.
- EVIDENCE: `npm install --package-lock-only --ignore-scripts` changed only the exact add-on SDK
  package and lock entries. `npm ci` installed add-on SDK 1.3.0 and Clockify SDK 5.0.0.
- EVIDENCE: `npm run typecheck`, all 4 test files and 6 tests, `npm run build`,
  `npm audit --audit-level=high`, `git diff --check`, and the allowed-file check passed.
- EVIDENCE: The audit reported zero vulnerabilities. Product source and tests did not change.

### Conclusion and remaining proof

- INFERENCE: Add-on SDK 1.3.0 is statically compatible with the completed foundation.
- RISK: Add-on SDK 1.3.0 still has no authenticated developer-workspace receipt. PASS-06 must
  prove lifecycle, component, five-scope token, direct-download, and cleanup behavior with the
  finished product.

## PASS-02 — Clockify data layer — 2026-08-10

### Installed package contracts

- EVIDENCE: The installed `clockify-sdk-ts-115@5.0.0` declarations in
  `dist/esm/create-client.d.ts`, `dist/esm/with-response.d.ts`, and the generated resource clients
  confirmed the exact client factory, response-aware promise, request-option, and resource method
  signatures used by this pass.
- EVIDENCE: Installed `TimeEntry.d.ts` omits hydrated `project` and `task`, and declares
  `TIMEOFF` instead of the observed `TIME_OFF`. The data layer reads this drift only through
  `src/clockify/wire.ts`.
- EVIDENCE: Installed expense declarations keep envelope and receipt fields optional, while the
  real-SDK fetch fixtures also exercised live nullable and malformed wire cases.
- INFERENCE: One narrow runtime adapter is sufficient for the reviewed wire differences. It does
  not prove that a future upstream shape will remain compatible.

### Commands and results

- EVIDENCE: `npm run typecheck` passed under Node.js 22.23.1.
- EVIDENCE: `npm test` passed 10 test files and 196 tests.
- EVIDENCE: `npm run build` passed. `git diff --check` passed.
- EVIDENCE: Real SDK fetch fixtures proved exact abort-reason propagation, strict
  `Last-Page:true|false` parsing, empty/full terminal pages, contradictory and missing headers,
  page and record ceilings, duplicate IDs, both approval type sets, expense envelope validation,
  and stable receipt batches of four.
- EVIDENCE: Unit fixtures proved `TIME_OFF` and `TIMEOFF`, running-entry exclusion, fail-closed
  unsupported entry types, the 25-hour Europe/Belgrade date, approval history ordering,
  aggregate-first money, missing-rate failure, and bounded PNG/JPEG dimensions.

### Coverage

| Surface | Coverage | Missing proof |
|---|---|---|
| SDK client construction | REVIEWED | Live installation-token request on add-on SDK 1.3.0. |
| Wire normalization | REVIEWED | Additional live workspaces and future entry types. |
| Strict pagination and record limits | REVIEWED | Live extreme-page behavior. |
| Timezone, approval, and money rules | REVIEWED | Final PDF-to-Clockify UI comparison. |
| Expense metadata and receipt guards | REVIEWED | Final live receipt set and receipt deadline. |
| PDF renderer | NOT REVIEWED | PASS-03. |
| Export API and iframe UI | NOT REVIEWED | PASS-04 and PASS-05. |

### Uncertainty

- INFERENCE: PASS-02 collects complete render-ready data for the proved fixture contract and fails
  closed for every specified ambiguous state.
- RISK: Fixtures do not prove current developer-workspace hydration, capabilities, new entry
  types, or receipt behavior. PASS-06 remains the required live gate.

## PASS-03 — PDF engine — 2026-08-10

### Commands and results

- EVIDENCE: Under Node.js 22.23.1, `npm run typecheck` passed.
- EVIDENCE: `npm test` passed 12 test files and 226 tests. The focused chart and PDF run passed
  2 files and 30 tests.
- EVIDENCE: `npm run build` and `git diff --check` passed.
- EVIDENCE: `pdfinfo` reported A4 pages with fixed creation/modification time from the supplied
  `generatedAt`: 2 pages and 29,145 bytes for the timesheet fixture; 3 pages and 31,160 bytes for
  the expense fixture.
- EVIDENCE: Tests covered daily, target-week-start, month, and year buckets at the 31/32/93/94-day,
  120/121-month, and 120/121-year boundaries; partial periods; deterministic stacked-bar and
  donut geometry; strict six-digit colors; empty data; both-font code-point sanitation; exact
  abort/deadline failure; the 2,000-page cap; and the 50 MiB streaming cap.
- EVIDENCE: PDF text extraction proved exact fixture page counts, status and warning text,
  literal entity text, Cyrillic plus `đ`/`ć`, fixed footers, the accepted-receipt caption, the
  explicit receipt-omission reason, and absence of fixture entity IDs.

### O1 operator review

- Legibility: Both PDFs used embedded DejaVu Sans regular/bold. Headers, approval history, totals,
  warnings, charts, tables, captions, and footers were readable at normal page scale.
- Clipping: All five rasterized pages kept content inside the 40-point margins. Long approval and
  entity text wrapped without clipping. The second timesheet page repeated the table header.
- Page breaks: The timesheet broke once before its second entry and retained the table context on
  page 2. The expense PDF broke from the summary to the accepted-receipt appendix and again to the
  omitted-receipt appendix. Every page had its own page number, fixed timestamp, timezone, and
  totals-source footer.
- Status and warnings: The latest Approved state, older Withdrawn state, overlapping Rejected
  state, incomplete-rejected-history notice, invalid-context count, visible warning, and excluded
  running-entry count were present and distinct. No approval ID was visible.
- Chart labels: The stacked chart showed 0/1/2-hour grid labels, both fixture dates, Billable and
  Non-billable keys, and `H:MM:SS` bucket totals without overlap.
- Donut geometry: The two contiguous project segments, centered `3:00:00` total, and 66.7%/33.3%
  legend were clear. Segment labels and colors matched the fixture data.
- Currency grouping: Timesheet Amount and Cost remained separate EUR and USD totals. Each expense
  row, right-aligned day total, and grand total used the proved EUR default currency.
- Character coverage: Cyrillic, `đ`, and `ć` rendered in headings and table text. Literal
  `&amp;` and tag-like text stayed literal. C0/C1 controls were absent and the unsupported fixture
  symbol became the replacement glyph.
- Accepted receipt: The accepted square PNG was scaled proportionally to the available content
  bounds, stayed within the margins, and did not overlap its caption or footer.
- Omission text: The third expense page showed the complete fixture download-timeout omission
  reason below its caption.
- Privacy: No user, workspace, project, task, approval, expense, or file fixture ID appeared in
  visible text or a footer.

### Coverage

| Surface | Coverage | Missing proof |
|---|---|---|
| Shared A4 layout, fonts, sanitation, footers, and caps | REVIEWED | Live unusually long entity text. |
| Time chart and project donut | REVIEWED | Final live data comparison. |
| Timesheet ordering, approval context, totals, and table | REVIEWED | Final Clockify UI comparison. |
| Expense day groups, totals, receipts, and omissions | REVIEWED | Live multi-size receipt set. |
| Export API and iframe UI | NOT REVIEWED | PASS-04 and PASS-05. |

### Uncertainty

- INFERENCE: PASS-03 produces bounded, readable PDFs for the reviewed input contracts and rejects
  owned abort, deadline, page-limit, and byte-limit failures without returning partial bytes.
- RISK: Synthetic fixtures and operator inspection do not prove the finished API response,
  browser download, or live Clockify values. PASS-04 through PASS-06 remain required.

## PASS-04 stop — duplicate Authorization transport — 2026-08-10

- EVIDENCE: A local Node.js 22.23.1 raw-HTTP probe sent two dummy `Authorization` header lines to
  the installed add-on SDK 1.3.0 Node request adapter. `IncomingMessage.rawHeaders` contained two
  lines, but the adapter's normalized `AddonRequest.headers.authorization` contained only the
  first value.
- EVIDENCE: The installed `dist/esm/adapters/node-http.js` passes `req.headers` to the add-on and
  checks `rawHeaders` only for duplicate `Content-Length`. The route-level
  `getClockifyHeaderValues` helper therefore cannot observe this duplicate at the real Node HTTP
  boundary, although it rejects arrays and comma-folded values in direct handler tests.
- INFERENCE: The reviewed requirement to accept exactly one `Authorization` value cannot be
  enforced through the mandated installed Node adapter. A second raw header can be discarded
  before the verified-viewer guard runs.
- RISK: Direct add-on handler tests would give a false green result for this transport case. A
  server-side raw-header guard or an add-on SDK adapter fix is needed to prove the requirement.
- RESULT: PASS-04 stopped under the installed-runtime-contradiction and no-improvised-architecture
  rules. The last complete commit is `dc7f4cb66a23b306e96a42dfd0eb67b8988fc3f7`
  (`feat: render export PDFs`). The uncommitted PASS-04 worktree is preserved.
- NEXT DECISION: Update the reviewed plan to authorize one exact remedy: an add-on SDK release that
  preserves duplicate Authorization values, a bounded `server.ts` raw-header guard/custom adapter,
  or a revised contract explicitly limited to normalized `AddonRequest` values.

## PASS-04 resolution and authenticated export routes — 2026-08-10

### Stop resolution

- EVIDENCE: The user authorized continuation after the duplicate-header stop. The bounded remedy
  keeps the SDK HTTP server and prepends one synchronous `rawHeaders` normalization listener. When
  Node receives more than one case-insensitive `Authorization` line, the listener restores all raw
  values as an array before the SDK converts the request.
- EVIDENCE: A real raw-TCP server test sent one valid signed bearer value and one second dummy
  value with different header casing. The private route returned the exact `UNAUTHORIZED` JSON.
  The same signed bearer value as one header passed authentication and reached `NOT_INSTALLED`.
- INFERENCE: The bounded listener closes the installed SDK 1.3.0 transport gap without replacing
  its HTTP adapter or weakening the verified-viewer guard.

### Commands and results

- EVIDENCE: Under Node.js 22.23.1, `npm run typecheck` passed.
- EVIDENCE: The focused route and server run passed 2 files and 37 tests.
- EVIDENCE: `npm test` passed 13 test files and 261 tests.
- EVIDENCE: `npm run build` and `git diff --check` passed.

### Route and boundary proof

- EVIDENCE: Tests proved registration of only `GET /api/users`,
  `POST /api/export/timesheet`, and `POST /api/export/expenses`; no ticket route exists.
- EVIDENCE: Signed-token tests covered missing, repeated, folded, malformed, expired, and incomplete
  bearer tokens; exact admin enforcement; exact installation keys; missing, inactive, null-load,
  wrong-workspace, deleted-during-work, and disabled-during-work installations.
- EVIDENCE: Validation tests covered query rejection, plain and null-prototype objects, exact keys,
  string values, the 128-code-point user boundary, strict ISO dates, and ordered dates.
- EVIDENCE: Stable-error tests covered every application code and fixed message, numeric and string
  SDK body codes, 401, 403, 429 precedence, other API failures, connection failures, SDK and raw
  aborts, SDK timeouts, unrelated deadline lookalikes, and error-data non-disclosure.
- EVIDENCE: Fake-timer tests proved distinct frozen request-local data, receipt-item,
  receipt-phase, and overall reasons; absolute deadlines; the soft receipt cutoff; terminal raw
  receipt aborts; no receipt timer for timesheets; and timer cleanup.
- EVIDENCE: Concurrency tests proved one active export per workspace, two per process, no queue,
  validation before admission, no admission for the users route, and release after every tested
  build, collection, receipt, render, byte, response-construction, deletion, and timeout failure.
- EVIDENCE: Response tests proved a `Uint8Array` body, exact byte length, the 50 MiB boundary,
  security headers, ASCII fallback names, RFC 5987 UTF-8 names, request-header isolation, Unicode
  caps, and removal of path, control, dot-sequence, and unpaired-surrogate attacks.

### Coverage

| Surface | Coverage | Missing proof |
|---|---|---|
| Viewer, admin, installation, and raw-header transport | REVIEWED | Live Clockify iframe token. |
| Request validation and stable JSON errors | REVIEWED | Live upstream failure variants. |
| Admission, deadlines, cleanup, and phase rechecks | REVIEWED | Multi-replica coordination is outside the one-replica contract. |
| PDF response size, headers, and filenames | REVIEWED | Browser download through the live iframe. |
| Iframe UI | NOT REVIEWED | PASS-05. |

### Uncertainty

- INFERENCE: PASS-04 returns either one complete bounded PDF or one stable JSON failure for the
  reviewed one-replica contract.
- RISK: Local signed tokens and injected Clockify dependencies do not prove the developer-workspace
  iframe, live installation token, live upstream data, or browser download. PASS-05 and PASS-06
  remain required.

## PASS-05 — iframe export controls — 2026-08-10

### Commands and results

- EVIDENCE: Under Node.js 22.23.1, `npm run typecheck` passed.
- EVIDENCE: The focused happy-dom and server run passed 2 files and 63 tests. The UI file passed
  58 tests.
- EVIDENCE: `npm test` passed 14 test files and 321 tests.
- EVIDENCE: `npm run build` produced the external `dist/static/app.js` bundle at 267.6 kB and
  copied the external stylesheet. `git diff --check` passed.
- EVIDENCE: One concurrent full-suite run observed a transient failure in the existing collector
  cancellation signal assertion. Its immediate isolated retry passed, the exact test then passed
  10 consecutive isolated runs, and the root full-suite run passed. No collector file changed in
  this pass.

### Secure boot and bridge proof

- EVIDENCE: Signed component context is escaped into `data-parent-origin`, `data-theme`, and
  `data-language`. Tests proved the exact `DARK`/`DEFAULT` theme boundary and external-only script
  and stylesheet markup with no inline script, style, or JSON block.
- EVIDENCE: Happy-dom tests proved that startup accepts exactly one nonblank token, captures it,
  removes every `auth_token` value, preserves the remaining query and hash, and exposes the cleaned
  URL before bridge creation, API creation, or the first API call.
- EVIDENCE: Tests proved exact parent-origin and window-source message checks through the SDK
  bridge, closure-only token replacement, a 25-minute proactive refresh, a five-second on-demand
  limit, and idempotent timer/subscription/bridge disposal on `pagehide`.

### API, download, and screen proof

- EVIDENCE: API tests proved same-origin relative paths, `cache: no-store`, one bearer header,
  exactly one refresh-and-retry after the first 401, fixed reload handling after refresh failure or
  a second 401, no retry for other failures, strict JSON media and R1 shape checks, and generic
  handling of malformed or non-JSON failures.
- EVIDENCE: Download tests proved PDF media enforcement before blob reading, UTF-8 `filename*`
  precedence, quoted and unquoted ASCII names, exact safe fallbacks, unsafe-name rejection, one
  hidden appended/clicked/removed anchor, and object-URL revocation after 1,000 milliseconds.
- EVIDENCE: Fixed-clock tests proved every week and month preset for MONDAY and SUNDAY starts in
  America/New_York and Asia/Tokyo, user-change recalculation, Custom preservation, viewer/first-user
  selection, the empty-user state, capability notices, permanent expense-only disablement, shared
  busy state, status cleanup, and `showToast("error", message)`.
- EVIDENCE: Static guards and source review found no `innerHTML` assignment, token storage, cookie,
  console, or `toastrPop` method call in the UI modules. All dynamic values use DOM creation and
  `textContent`.

### Coverage

| Surface | Coverage | Missing proof |
|---|---|---|
| Escaped verified component context and external assets | REVIEWED | Live signed iframe claims. |
| URL token cleanup and SDK bridge authority | REVIEWED | Live refresh message timing. |
| Strict users API and direct PDF download | REVIEWED | Browser/network proof against the live server. |
| Timezone presets, capability states, and busy cleanup | REVIEWED | Live user interaction and visual check. |
| Developer workspace installation and exports | NOT REVIEWED | PASS-06. |

### Uncertainty

- INFERENCE: PASS-05 keeps the component token in memory only, removes it from browser history
  before use, and creates downloads only for validated PDF responses.
- RISK: Happy-dom, signed server fixtures, and the built bundle do not prove the real Clockify
  parent bridge, CSP console, live refresh, or browser download. PASS-06 remains the required live
  gate.

## PASS-06 stop — browser fetch invocation — 2026-08-10

### Start gate and lifecycle proof

- EVIDENCE: The pass started from clean `main` at `79598aa73f42550732ebdb94ad6c342e9f1c4c79`
  (`feat: add iframe export controls`) with no remote. Node.js was 22.23.1, add-on SDK was exactly
  1.3.0, Clockify SDK was exactly 5.0.0, and the installation table initially contained zero rows.
- EVIDENCE: The rolling local gate passed typecheck, 14 test files and 321 tests, and the build
  before live work. The local server and one quick tunnel returned 200 health responses; the
  tunnel hostname and configured values were kept out of this file.
- EVIDENCE: The final schema 1.5 manifest installed in the developer workspace. The local database
  contained exactly one ACTIVE row, and a read-only probe confirmed that its encrypted payload
  decrypted and had the required installation shape without printing any payload value.
- EVIDENCE: One disable operation changed that row to INACTIVE and one enable operation restored it
  to ACTIVE. The server received both fixed status-update lifecycle messages.

### Smallest reproducible product defect

- EVIDENCE: Chrome 151 loaded the external component HTML, stylesheet, script, and icon with 200
  responses. The one-screen form rendered, but its status became the fixed `The request failed.`
  message and the user selector remained empty.
- EVIDENCE: A sanitized request counter observed zero normal `GET /api/users` requests from the
  application. The same loaded iframe, using the same captured viewer token without printing or
  persisting it, then performed a direct same-origin `GET /api/users` and received 200
  `application/json`. The response passed the strict public shape check, contained 10 users, and
  reported both Approvals and Expenses capabilities. No token, URL query, ID, name, email, body,
  or installation payload was printed or stored in this evidence.
- EVIDENCE: A minimal Chrome runtime probe reproduced the client call form. Assigning the native
  function as `{ fetchImpl: fetch }` and calling `environment.fetchImpl(...)` threw a `TypeError`
  classified as `Illegal invocation`; calling bare `fetch(...)` for the same page returned an HTTP
  response. The built client stores native `fetch` in `src/ui/api.ts` and invokes it through the
  environment property, then converts the thrown value to the fixed generic API error before any
  request is sent.
- RESULT: This is a product defect at the live browser boundary, not an installation, route,
  viewer-token, capability, or upstream-data failure. PASS-06 stopped under its explicit rule.
  No product source or test was changed. The five-scope matrix, both browser downloads, and the
  Clockify-to-PDF comparison were not run and remain unproved. An updated reviewed plan is required
  before fixing the UI client and repeating PASS-06.

### Cleanup proof

- EVIDENCE: The ignored cleanup ledger contained only the installation and its reversible status
  change; no time entry, approval, expense, or receipt was created or modified.
- EVIDENCE: The add-on was enabled before uninstall. The server received the fixed installation
  deletion message, a refreshed Add-ons view contained zero matching product rows, and the local
  installation table contained zero rows.
- EVIDENCE: The ledger recorded the installation as deleted and verified absent, while the status
  change remained restored and verified active before uninstall. Only after those checks passed
  was the private ledger deleted.
- EVIDENCE: The scoped app server and tunnel were stopped. Port 8790 had no listener and no quick
  tunnel process still targeted it. The live environment file, SQLite database and sidecars,
  encryption key, helper scripts, and browser captures were deleted; the synthetic PASS-03 review
  PDFs were retained as ignored local artifacts.

### Coverage

| Surface | Coverage | Missing proof |
|---|---|---|
| Exact SDK versions, install, decryptability, ACTIVE, disable, enable, uninstall | REVIEWED | None for the exercised lifecycle. |
| Real iframe assets and authenticated users route | PARTIALLY REVIEWED | Normal UI dispatch is blocked by the native-fetch invocation defect. |
| Final five-scope installation-token matrix | NOT REVIEWED | Stopped before this step. |
| Browser PDF downloads and exact Clockify comparison | NOT REVIEWED | Stopped before this step. |

### Uncertainty

- INFERENCE: Binding or otherwise preserving the native fetch receiver should allow the browser
  client to reach the already working authenticated route, but no remedy was implemented or tested
  because PASS-06 does not authorize product fixes.
- RISK: The release candidate definition is not met. Live S2 data, receipts, both final PDFs, and
  every value-by-value UI comparison remain open until an updated plan authorizes the fix and a
  complete PASS-06 rerun.

## PASS-05R — browser fetch receiver recovery — 2026-08-15

### Reproduction and correction

- EVIDENCE: The reviewed plan now records the narrow PASS-05R recovery and makes
  `fix: preserve browser fetch receiver` the rolling predecessor for PASS-06.
- EVIDENCE: Before the source change, a receiver-sensitive default-fetch test failed: it threw
  `Illegal invocation`, the client converted that value to the fixed generic API error, and the
  users request did not resolve. The test did not inject a fetch implementation.
- EVIDENCE: The correction binds only the default browser `fetch` to `globalThis`; an injected
  `fetchImpl` still follows the existing unmodified injection path. The receiver-sensitive test
  now reaches the relative `GET /api/users` request, observes the global receiver, and verifies
  the existing no-store and single-Authorization-header contract.

### Commands and results

- EVIDENCE: Under Node.js 22.23.1, `npm run typecheck` passed.
- EVIDENCE: `npx vitest run tests/ui.test.ts` passed 1 file and 59 tests.
- EVIDENCE: `npm test` passed 14 files and 322 tests.
- EVIDENCE: `npm run build` passed, produced the external `dist/static/app.js` bundle at
  267.6 kB, and `git diff --check` passed.

### Coverage and uncertainty

| Surface | Coverage | Missing proof |
|---|---|---|
| Default browser fetch receiver and injected-fetch seam | REVIEWED | Real iframe network dispatch. |
| Developer workspace installation and exports | PARTIALLY REVIEWED | Complete repeated PASS-06 matrix, downloads, comparisons, and cleanup. |

- INFERENCE: The regression test and minimal receiver binding address the exact browser-call form
  that stopped the prior PASS-06 attempt.
- RISK: The final developer-workspace iframe, five-scope matrix, both PDF downloads, each
  Clockify-to-PDF comparison, and cleanup proof must still be rerun under PASS-06.

## PASS-06 stop — developer registration unavailable — 2026-08-15

### Repeated start gate and environment proof

- EVIDENCE: PASS-06 started from clean `main` at `3afbc29364f278c62ab2befa88a58c4ef36530ca`
  (`fix: preserve browser fetch receiver`) with no remote. Node.js was 22.23.1, the exact locked
  SDK versions were 1.3.0 and 5.0.0, and typecheck, build, and 14 test files / 322 tests passed.
- EVIDENCE: The local installation table contained zero rows before live work. A scoped local
  server and one quick tunnel each returned 200 health checks. A first nonpersistent process start
  ended with its command shell; the repeated bounded foreground-session start proved both local and
  tunnel health responses before browser work continued.

### New external prerequisite stop

- EVIDENCE: The authenticated developer workspace exposed one discoverable development add-on
  install control, but it was disabled. No installation request, lifecycle callback, normal iframe
  request, workspace mutation, test entity, or download occurred; the local table remained at zero
  rows and the scoped server recorded zero lifecycle events.
- EVIDENCE: The authenticated developer portal contained no existing registration matching this
  product. Its available alternative opens a new external-add-on draft flow. Creating a new
  registration is outside the approved reuse/update path and cannot be inferred under the explicit
  no-publication boundary, so the draft was not saved.
- RESULT: This is an environment/authority prerequisite, not a product defect. PASS-06 cannot
  reach installation, the five-scope matrix, iframe dispatch, PDF downloads, or comparison proof
  until the owner identifies an existing usable development registration or explicitly authorizes
  creating a development-only registration and its allowed lifecycle.

### Cleanup proof

- EVIDENCE: The private cleanup ledger was created before the attempted reversible install path;
  because the control was disabled, it recorded no successful external mutation. The scoped server,
  tunnel, SQLite files and sidecars, key, logs, and ledger were removed from the workspace after
  the zero-row and zero-listener checks. The removal was recoverable local cleanup; no private live
  artifact remains under `app/var/`.

### Uncertainty

- RISK: No valid conclusion about the fixed iframe dispatch can be drawn from this attempt because
  Clockify did not issue an installation or component request. The PASS-06 data/PDF proof and
  PASS-07 remain unstarted.

## PASS-06 resumed — direct developer-portal installation — 2026-08-15

### Installation and component proof

- EVIDENCE: The approved local preflight passed under Node.js 22.23.1 with exact add-on SDK 1.3.0
  and Clockify SDK 5.0.0. Typecheck, 14 test files / 322 tests, and the production build passed.
  The only worktree change was this sanitized PASS-06 evidence ledger.
- EVIDENCE: A scoped local server and one temporary HTTPS tunnel each passed a health check. The
  manifest was installed directly through the existing `developer.clockify.me` workspace Add-ons
  page. No Marketplace page, listing, submission, publication, or production environment was
  opened or changed.
- EVIDENCE: The local installation table contained exactly one ACTIVE row. A read-only probe
  decrypted that row and verified its required installation fields without printing a payload,
  credential, identifier, URL, or token. The ignored cleanup ledger recorded the installation.
- EVIDENCE: Both the Approvals tab component and the sidebar component loaded the finished export
  UI. Each populated the user selector with 10 members. The visible Clockify URL contained no
  `auth_token`, and the browser reported no CSP, mixed-content, cross-origin, or fetch-receiver
  error.

### Existing-data assessment

- EVIDENCE: The installation-token collector confirmed that both Approvals and Expenses are
  enabled. It found approved historical ranges, but none contained matching completed time entries
  or expenses for the selected user.
- EVIDENCE: A sanitized read-only scan of all 10 developer-workspace members found no existing
  range with the PASS-06 requirements together: a completed REGULAR entry, TIME_OFF/TIMEOFF entry,
  nonzero billable rate, cost rate when available, exact approved request, expense, and image
  receipt.
- RESULT: The final five-scope matrix, browser downloads, PDF-to-Clockify comparison, and PASS-07
  cannot complete without temporary developer-workspace test entities or an owner-provided range.
  No time entry, approval request, expense, receipt, or other workspace data was created or
  changed during this attempt.

### Cleanup after the existing-data stop

- EVIDENCE: The development portal confirmed that the temporary add-on was absent after uninstall.
  The server received its deletion lifecycle callback, and the local installation table contained
  zero rows.
- EVIDENCE: The scoped server and temporary tunnel stopped. Port 8790 had no listener. The ignored
  database files, encryption key, cleanup ledger, and runtime logs were moved to the system Trash
  after the zero-row check. No private live artifact remains under `app/var/`.

## PASS-06 stop — developer workspace credentials rejected — 2026-08-15

- EVIDENCE: The explicitly supplied developer-workspace API credential and workspace identifier
  were present, nonblank, and free of whitespace. A bounded read-only preflight against the
  developer API rejected the credential with HTTP 401 before any workspace read or write.
- RESULT: No project, time entry, Time Off request, approval, expense, receipt, installation, or
  other developer-workspace entity was created or changed. Product source remains unchanged.
- REQUIRED EXTERNAL ACTION: Refresh the developer-workspace API credential in the task environment,
  then rerun this PASS-06 data setup and proof path.

## PASS-06 stop — developer API cannot create export fixtures — 2026-08-15

### Explicit developer authorization and bounded setup

- EVIDENCE: A newly supplied developer-workspace API credential was verified against the intended
  developer workspace. The earlier task-environment credential remained rejected; no credential
  value, identifier, URL, name, email, or response body is recorded here.
- EVIDENCE: Read-only checks found active Time Off policies with automatic-entry configuration,
  active projects, rated users, and no existing expense category. No existing range met the full
  PASS-06 fixture requirements.
- EVIDENCE: Before the first write, an ignored private cleanup ledger recorded each temporary
  resource. The API created exactly one temporary expense category and one temporary project with a
  project-level billable-rate fixture. No time entry, Time Off request, approval, expense, receipt,
  add-on installation, or product-source change occurred.

### Confirmed permission boundary and cleanup

- EVIDENCE: The API rejected cross-user time-entry creation with HTTP 400. It then rejected
  authenticated-user time-entry creation with HTTP 403. Both calls returned before a time-entry ID
  existed; no blind retries or alternate write routes were used.
- EVIDENCE: Clockify requires active disposable resources to be archived before deletion. The
  temporary project and category followed that lifecycle, were deleted, and were absent from both
  active and archived resource listings afterward.
- RESULT: The supplied credential supports limited workspace metadata operations but cannot create
  the completed regular entry required for a valid developer export fixture. PASS-06 cannot reach
  Time Off, approval, expense/receipt, PDF, browser-download, comparison, or scope-matrix proof
  with this credential alone.

### Required external action

- Provide a developer-workspace credential that can create completed time entries for its own user,
  or provide an already complete, approved developer range with an image receipt. No Marketplace or
  production action is required.

### Developer-portal corroboration

- EVIDENCE: The authenticated developer portal exposed the Timesheet and an existing billable
  project with a nonzero project rate. Its selected row contained seven native duration inputs, but
  the row was visibly marked as disabled by the portal. Standard duration input and blur/submit
  attempts were discarded; no UI time entry was created.
- RESULT: Both the API and the developer portal deny the time-entry write needed for the fixture.
  The blocker is a developer-workspace permission/configuration boundary, not an add-on code path.

## PASS-06 complete — self-scoped developer export proof — 2026-08-15

### Corrected write boundary and fixture setup

- EVIDENCE: The earlier generic time-entry route rejected a self write, but the documented
  user-scoped route accepted one completed regular entry for the authenticated user. The entry
  included every required Time Entry custom field, used a nonzero hourly rate, and was recorded in
  the private cleanup ledger before later work continued.
- EVIDENCE: One receipt expense, one approved Time Off request for a working day, and one approved
  weekly Timesheet-and-Expense submission were created in the developer workspace. The Time Off
  request generated one completed `TIME_OFF`/`TIMEOFF` entry. A second future Time Off request
  confirmed the same request shape, but did not generate an entry before its start date.
- INFERENCE: The earlier write stop was specific to the generic route, not to the supplied
  developer credential. The self-scoped request is the valid boundary for this fixture.

### Developer-portal installation and downloads

- EVIDENCE: A scoped local server and one temporary HTTPS tunnel returned healthy responses. The
  manifest was installed through the existing developer workspace Add-ons page only. No
  Marketplace, publication, production, or registration action occurred.
- EVIDENCE: The installation table contained one active row after installation. Both the Approvals
  tab component and the sidebar component loaded the export controls and completed the authenticated
  user-directory request.
- EVIDENCE: The browser downloaded a valid one-page Timesheet PDF and a valid two-page Expense
  PDF. Both files began with `%PDF`.

### Live source-to-PDF comparison

- EVIDENCE: The Timesheet PDF contained the completed regular duration, the completed automatic
  Time Off duration, the computed hourly amount, the computed cost amount, and the exact Approved
  approval context from the selected week.
- EVIDENCE: The Expense PDF contained the source expense total, the exact Approved approval
  context, and an accepted receipt appendix. The source expense had an image receipt.
- EVIDENCE: The authenticated add-on flow completed workspace, user, approval, time-entry,
  expense, and receipt reads with the manifest's five reviewed read scopes.
- INFERENCE: The finished developer component reads the complete fixture and renders both product
  PDFs through the browser download path.

### Cleanup and residual history

- EVIDENCE: The regular entry, automatic Time Off entry, expense, and temporary category were
  absent from their user or category listings after cleanup. The approval request moved to
  `WITHDRAWN_APPROVAL`.
- EVIDENCE: Clockify rejected deletion of an already approved Time Off request. The two requests
  were changed to `REJECTED`; their automatic entry was then absent. The rejected request history
  remains visible because this API exposes no deletion path after approval.
- EVIDENCE: The add-on was uninstalled through the developer portal. The delete lifecycle left zero
  installation rows. The scoped server and tunnel stopped, the test port had no listener, and the
  private cleanup ledger, database files, encryption key, and browser PDFs were moved to the system
  Trash. The pre-existing `var/review-pdfs` directory was preserved.

### Scope and remaining limits

| Surface | Coverage | Remaining limit |
|---|---|---|
| Developer add-on install, lifecycle, and both components | REVIEWED | Other developer workspaces. |
| Five-scope live collection and receipt download | REVIEWED | Production installation token behavior. |
| Timesheet and expense browser downloads | REVIEWED | Other browsers and larger live ranges. |
| Regular, Time Off, approval, expense, rate, and receipt PDF values | REVIEWED | Additional data shapes and currencies. |
| Cleanup | REVIEWED WITH RESIDUAL HISTORY | Clockify retains rejected Time Off request history. |

### Uncertainty

- RISK: This is developer-workspace proof only. It does not prove production deployment,
  Marketplace behavior, cross-workspace behavior, or removal of rejected Time Off request history.

## PASS-07 — hardening and local release candidate — 2026-08-15

### Contract review and added proof

- EVIDENCE: Receipt work uses stable batches of four. Export admission permits one active export per
  workspace and two active exports per process. The application adds no retry loop; the Clockify
  client has its configured four read retries.
- EVIDENCE: Existing abort tests prove that an unowned terminal abort remains terminal. A new mocked
  client test proves that `X-RateLimit-Reset` delays a retry until its stated reset time. The prior
  retry test already proves `Retry-After` handling.
- EVIDENCE: A new logger test proves that direct Authorization, installation-token, API-key, and JWT
  values are redacted. Route failures use the fixed message `API route failed` and the route,
  stable code, stable status, and optional request identifier fields only.
- EVIDENCE: Component response tests now assert `no-store`, `no-referrer`, `nosniff`, the exact
  developer frame ancestor, and self-only `connect-src` and `style-src` rules. Existing UI tests
  prove that `auth_token` is removed before API calls and that the UI has no browser token storage.
- EVIDENCE: README now describes the finished product, limits, developer loop, local checks,
  architecture, security rules, evidence location, and production prerequisites. It makes no
  production or Marketplace claim.

### Local release gate

- EVIDENCE: Under Node.js 22.23.1, the exact add-on SDK 1.3.0 and Clockify SDK 5.0.0 installed with
  `npm ci`. `npm ls --depth=0` contained the expected top-level package set.
- EVIDENCE: Typecheck passed. The full suite passed 14 files and 324 tests. The production build
  passed and produced the external browser bundle.
- EVIDENCE: `npm audit --audit-level=high` reported zero vulnerabilities. Gitleaks scanned Git
  history and `dist` with redaction enabled and reported no leak. `npm pack --dry-run` completed
  without creating a package artifact. `git diff --check` passed.
- EVIDENCE: An isolated no-hardlink clone used only the local repository as its `origin`. In that
  clone, dependency installation, typecheck, the full test suite, build, and clean-status checks
  passed. The temporary clone was moved to the system Trash.

### Final coverage ledger

| Surface | Coverage | Remaining limit |
|---|---|---|
| Collection, paging, rate limits, cancellation, and receipts | REVIEWED | Additional live API shapes. |
| PDF layout, fonts, limits, and content rules | REVIEWED | Additional live long-text cases. |
| Route authentication, headers, errors, deadlines, and admission | REVIEWED | Production infrastructure. |
| Iframe token handling, API calls, downloads, and controls | REVIEWED | Other browsers and Clockify origins. |
| Developer installation and final browser PDFs | REVIEWED | Production installation and Marketplace. |
| Logging and secret handling | REVIEWED | Runtime log aggregation configuration. |
| Cleanup | REVIEWED WITH RESIDUAL HISTORY | Clockify retains rejected Time Off request history. |

### Release boundary

- RESULT: This repository is a local developer-environment release candidate. It has no remote,
  tag, deployment, production installation, or Marketplace publication.
- RISK: Production remains blocked until the listed README prerequisites are supplied and a separate
  production release plan proves them. The rejected Time Off request history from PASS-06 remains
  visible in the developer workspace, although its automatic Time Off entry was removed.
