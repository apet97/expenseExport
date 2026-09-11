# expenseExport audit remediation status

This file tracks the findings from `/Users/15x/Downloads/expenseExport-audit-report.md` that have been fixed in this repository and the findings that remain deferred.

## Fixed

### Production blockers

| # | Finding | Fix summary | Commit |
|---|---------|-------------|--------|
| 1 | Production deployment auto-generates the encryption key | `config.ts` requires an explicit `TOKEN_ENCRYPTION_KEY_HEX` for any non-`development` environment; `ecosystem.config.cjs` sets `NODE_ENV` and reads the key from an env var. | `c1108a0` |
| 2 | PDF table rows can spawn a cascade of blank pages | `drawZebraRow` caps row height, passes `height`/`ellipsis` to `doc.text()`, and avoids calling `addPage()` twice. | `815c10f` |
| 3 | Multi-currency totals in the PDF are collapsed to one line | `drawTotalsBand` splits on `\n`, sanitizes each line, and draws each line separately. | `815c10f` |
| 4 | `BREAK` and `HOLIDAY` time entries are rejected | `wire.ts` and `domain/model.ts` accept `BREAK` and `HOLIDAY`; normalization enforces non-billable breaks and preserves holiday billability. | `ca89c8b` |
| 5 | Clockify `backendUrl` JWT claim is not stored or used | Lifecycle handler persists `backendUrl`; `buildClockifyClient` passes it to `resolveClockifyApiBaseUrl`. | `f3cda43` |

### Security and config issues

| # | Finding | Fix summary | Commit |
|---|---------|-------------|--------|
| 6 | `buildClockifySecurityHeaders` is called and discarded | The returned headers are now captured and merged into the `icon`, `app.js`, `app.css`, and `healthz` custom responses. | `cc6f146` |
| 7 | Admission lock is process-local | SQLite-backed admission lock with TTL per workspace. | `07ee2f6` |
| 8 | Logger sanitizer is shallow and can throw | `sanitize` now recursively walks objects/arrays, redacts nested secret keys and JWTs, handles circular references, and `JSON.stringify` is wrapped in `try/catch` with a safe fallback. | `cc6f146` |
| 9 | No graceful shutdown | `createApp` returns a `close()` function; `main.ts` registers `SIGTERM`/`SIGINT` handlers that close the server and database. | `06cdc21` |
| 10 | SQLite `busy_timeout` is not configured | `openDatabase` now sets `busy_timeout = 5000` and `synchronous = NORMAL`. | `06cdc21` |

### Correctness and functionality issues

| # | Finding | Fix summary | Commit |
|---|---------|-------------|--------|
| 11 | `formatMoney` hardcodes 2 decimal places | `formatMoney` now uses an ISO 4217 minor-unit lookup table and handles 0-, 2-, 3-, and 4-decimal currencies. | `d884ff8` |
| 12 | Expense `date` only accepts RFC3339 instants | `parseInstant` falls back to `yyyy-MM-dd` calendar dates and synthesizes local midnight in the user's time zone for expenses. | `b8b0b16` |
| 18 | Request validation runs after installation lookup | `assertNoQuery` and `readSelection` now run before `loadInstallation` in `handleUsers` and `handleExport`. | `61b6326` |

### Performance issues

| # | Finding | Fix summary | Commit |
|---|---------|-------------|--------|
| 13 | Donut chart palette is limited to 8 colors | Donut segments now use a validated categorical palette assigned by rank; segments get a white separator ring. | `bee5cca` |
| 14 | `TIMESHEET_AND_EXPENSE` approvals are fetched twice | `collectApprovals` returns raw `ApprovalCandidate[]`; `handleExport` fetches approvals once and passes the candidates to the bundle builders. | `252db84` |
| 15 | Record limit is per dataset, not per export | A shared `RecordCounter` is created per export and threaded through all collectors; the 20,000 cap now applies to the aggregate. | `252db84` |
| 17 | Several files are large, multi-responsibility modules | Decomposed `src/clockify/collect.ts`, `src/clockify/wire.ts`, `src/pdf/layout.ts`, `src/ui/app.ts`, and `src/api/routes.ts` into focused modules with public re-export barrels. | `e17d597` |

## Deferred

| # | Finding | Reason |
|---|---------|--------|
| 16 | Approval collection is not filtered server-side by user | The endpoint has no `user-id` or `dateRange` query param. The audit-recommended `updatedAt` cutoff was reviewed and rejected because `updatedAt` does not correlate with the approval's `dateRange`; using it would silently drop `overlappingApprovals` that have an old update time but still intersect the selected period. `TIMESHEET_AND_EXPENSE` is now fetched once per export and the shared 20,000-record cap applies, so the impact is mitigated. |

## Validation

- `npm run build`: passed
- `npm run typecheck`: passed
- `npm test`: 14/14 test files passed, 395 tests passed
- Smoke test against a non-production workspace: not run (no live workspace credentials available in this session)

## Notes

- All changes were committed from the orchestrator session after the worker + reviewer approval loop.
- No production secrets, tokens, or workspace IDs were added to the repository.
