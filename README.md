# Timesheet & Expense PDF Export

A Clockify add-on that lets workspace admins download a user's timesheet or expenses for a date
range as a PDF. It adds a **PDF Export** tab to Approvals and a sidebar entry.

The add-on only reads Clockify data. It never creates or changes time entries, expenses, projects,
or approvals, and it stores nothing except the encrypted installation token.

## Features

- Timesheet PDF: completed regular, break, holiday, and Time Off entries, approval history for the exact range,
  computed Amount and Cost totals grouped by rate currency, a tracked-time chart, and a project
  summary.
- Expense PDF: expense totals in the workspace default currency, with accepted PNG or JPEG
  receipts appended.
- Date presets (this/last week, this/last month) resolve in the selected user's time zone and
  week-start setting; custom ranges are validated inline.
- Follows the Clockify light or dark theme. Date ranges are formatted for the viewer's language.
- Fails closed: unsupported entry types or incomplete source data return an error, never a partial
  PDF.

## Layout

```
src/
  main.ts          process entrypoint
  server.ts        add-on wiring: lifecycle events, component pages, static assets, health
  manifest.ts      manifest, components, lifecycle descriptors
  config.ts        environment parsing and the local encryption key
  store.ts         SQLite installation store
  api/routes.ts    authenticated /api routes, deadlines, admission, PDF responses
  clockify/        Clockify client, paged collection, wire-format normalization
  domain/          models, approval context, money and time rules, error codes
  pdf/             A4 layout primitives, shared sections, charts, both renderers
  ui/              iframe app: token bridge, API client, screen, date formatting
tests/             vitest suites, one per module
```

## Requirements

- Node.js 22 (`.nvmrc`; `engines` allows 22.13 or newer).
- A public HTTPS origin that reaches this server, and the exact Clockify origin that embeds the
  component.
- A Clockify workspace on the Standard plan or higher for installation. Approvals and Expenses
  are detected separately: without Approvals the PDFs omit approval context; without Expenses the
  expense export is disabled.

## Configuration

| Variable | Required | Purpose |
|---|---|---|
| `PUBLIC_BASE_URL` | Yes | HTTPS origin of this server. |
| `CLOCKIFY_PARENT_ORIGIN` | Yes | Exact Clockify origin that embeds the component. |
| `PORT` | No | Listening port. Default: `8790`. |
| `ADDON_KEY` | No | Add-on key. Default: `approval-pdf-export`. |
| `DATABASE_PATH` | No | SQLite path. Default: `var/app.sqlite`. |
| `TOKEN_ENCRYPTION_KEY_HEX` | When `NODE_ENV` is not `development` | 32-byte AES-GCM key as 64 hex characters. |
| `NODE_ENV` | No | Any value other than `development` makes the encryption key mandatory. Otherwise the server creates and reuses `var/key.hex`. |
| `LOG_LEVEL` | No | `debug`, `info`, `warn`, or `error`. Default: `info`. |

Keep `var/key.hex` (or the configured key) together with the SQLite database. If either is lost,
reinstall the add-on.

## Development

```sh
export PATH="/opt/homebrew/opt/node@22/bin:$PATH"
npm ci
npm run typecheck
npm test
npm run build
```

`npm run build` compiles the server to `dist/` and bundles the iframe app to `dist/static/`.
Set `PDF_REVIEW_DIR=/some/dir` before `npm test` to keep the rendered fixture PDFs for a visual
check.

## Deployment (developer workspace)

The add-on runs on this machine under pm2 behind a named Cloudflare tunnel:

| What | Value |
|---|---|
| Public origin | `https://expense-export.wrongendpoint.com` |
| Manifest URL | `https://expense-export.wrongendpoint.com/manifest` |
| pm2 processes | `expense-export` (server), `expense-export-tunnel` (cloudflared) |
| Tunnel config | `~/.cloudflared/expense-export.yml` |
| State | `var/app.sqlite`; key from `$TOKEN_ENCRYPTION_KEY_HEX` |

Deploy a new build:

```sh
npm ci && npm run build
export TOKEN_ENCRYPTION_KEY_HEX="..."
pm2 startOrRestart ecosystem.config.cjs && pm2 save
curl -s https://expense-export.wrongendpoint.com/healthz
```

Install: open **Workspace settings → Add-ons** in the developer workspace, paste the manifest URL,
and click **Install**. Reinstall after changing `PUBLIC_BASE_URL` or `ADDON_KEY`, or after losing
`var/`.

The install target is the `developer.clockify.me` workspace only. There is no Marketplace listing
and no production deployment.

## Security

- Every lifecycle and component request is verified against the Clockify signature. Private API
  routes require exactly one bearer token, an admin role, and an active installation.
- Installation tokens are AES-GCM encrypted before they are written to SQLite.
- The iframe removes `auth_token` from the visible URL before its first API call and keeps the
  token in memory only.
- Component, JSON, and PDF responses send the SDK's browser security baseline, including
  `permissions-policy`, `referrer-policy`, `x-content-type-options`, and a
  `Content-Security-Policy` with `frame-ancestors` restricted to `CLOCKIFY_PARENT_ORIGIN`;
  static asset and health endpoint responses now also send the same baseline headers.
- Run one replica. Installation state is process-local; workspace export admission is coordinated through SQLite so multiple processes sharing the same database cannot export the same workspace concurrently.

## Limits

- Paging: 200 rows per page, at most 100 pages and 20,000 rows per export (shared across users, time entries, expenses, and approvals); 2,000,000 code points
  of rendered text.
- Receipts: batches of four, 15 s and 10 MiB per receipt, 20 MiB accepted in total. Receipts that
  miss the limit are listed as omitted in the PDF.
- Deadlines: 90 s for data, 240 s soft cutoff for receipts, 300 s for the whole export.
- Output: at most 2,000 pages and 50 MiB per PDF.
- Concurrency: one export per workspace and two per process; further requests get `EXPORT_BUSY`.
- The Clockify client retries reads four times and honors `Retry-After` and `X-RateLimit-Reset`.
