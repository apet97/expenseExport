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
