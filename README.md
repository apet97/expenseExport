# Timesheet & Expense PDF Export

This Clockify add-on creates PDF exports for a selected user and date range. It provides an
Approvals tab and a sidebar component for workspace admins.

The add-on reads Clockify data. It does not create or change Clockify time entries, expenses,
projects, or approvals.

## Features

- Creates a Timesheet PDF with completed regular and Time Off entries, approval context, computed
  Amount and Cost totals, a chart, and a project summary.
- Creates an Expense PDF with expense totals and accepted PNG or JPEG receipt appendices.
- Uses the workspace default currency for expense totals.
- Uses the selected user's time zone and week-start setting for date ranges.
- Shows the resolved date range formatted for the user's language, validates custom ranges inline,
  and shows export progress, the downloaded file name, and an error banner with a Retry action.
- Follows the Clockify light or dark theme.
- Rejects unsupported or incomplete source data. It does not return a partial export.

## Architecture and security

- The manifest uses schema 1.5, Standard plan, two admin-only components, and five read scopes:
  approvals, time entries, expenses, users, and workspace.
- Clockify sends signed lifecycle and component requests. Installation tokens are encrypted with
  AES-GCM before they are stored in SQLite.
- The server stores only installation state. It does not store exported data or receipt data.
- The iframe removes `auth_token` from the visible URL before it calls the local API. It keeps the
  token in memory only.
- Component HTML, JSON, and PDF responses use `no-store`, `no-referrer`, and `nosniff`. Component
  HTML also restricts its frame parent and allows scripts, styles, and API calls from this origin.
- Run one application replica. The SQLite database and encryption key must use the same durable
  backup and restore process.

## Requirements

- Node.js 22.23.1.
- An HTTPS public origin for Clockify callbacks and component requests.
- A Clockify developer workspace with Approvals and Expenses enabled for developer testing.

The checked versions are `@apet97/clockify-addon-sdk` 1.3.0 and
`clockify-sdk-ts-115` 5.0.0.

## Configuration

| Variable | Required | Purpose |
|---|---|---|
| `PUBLIC_BASE_URL` | Yes | HTTPS origin for this server. |
| `CLOCKIFY_PARENT_ORIGIN` | Yes | Exact Clockify origin that embeds the component. |
| `PORT` | No | Server port. Default: `8790`. |
| `ADDON_KEY` | No | Add-on key. Default: `approval-pdf-export`. |
| `DATABASE_PATH` | No | SQLite path. Default: `var/app.sqlite`. |
| `TOKEN_ENCRYPTION_KEY_HEX` | Production | 32-byte key as 64 hexadecimal characters. |
| `LOG_LEVEL` | No | `debug`, `info`, `warn`, or `error`. |

For local development, the server creates `var/key.hex` if no encryption key is set. Keep this key
with the SQLite database. If either item is lost, reinstall the add-on.

## Developer loop

1. Install dependencies and run the checks.
2. Start the server with an HTTPS public origin and the exact developer portal parent origin.
3. Install the served manifest through the developer workspace Add-ons page.
4. Open either PDF Export component, select a user and date range, and download both PDFs.
5. Uninstall the add-on and remove local test data when the test is complete.

Do not use a Marketplace page for this developer loop.

```sh
export PATH="/opt/homebrew/opt/node@22/bin:$PATH"
npm ci
npm run typecheck
npm test
npm run build

export PUBLIC_BASE_URL="https://your-https-origin.example"
export CLOCKIFY_PARENT_ORIGIN="https://developer.clockify.me"
npm start
```

## Limits and failure behavior

- Source paging uses 200 rows per page, up to 100 pages and 20,000 rows per dataset.
- Rendered source text is limited to 2,000,000 code points.
- Receipt downloads run in stable batches of four. Each receipt has a 15-second deadline, a
  10 MiB size limit, and PNG or JPEG dimension checks. Accepted receipts total at most 20 MiB.
- Export data has a 90-second deadline. Receipt work has a 240-second deadline. An export has a
  300-second total deadline.
- A PDF is limited to 2,000 pages and 50 MiB.
- Only one export runs for a workspace. At most two exports run in the process.
- The Clockify client has four read retries. It honors `Retry-After` and `X-RateLimit-Reset`.
  The application adds no second retry loop.

## Tests and evidence

Use these commands for normal local checks:

```sh
npm run typecheck
npm test
npm run build
git diff --check
```

- `tests/collect.test.ts` checks paging, source normalization, receipt limits, retries, and abort
  behavior.
- `tests/pdf.test.ts` checks layout, charts, fonts, page limits, and output limits.
- `tests/routes.test.ts` checks authentication, safe errors, headers, deadlines, and admission.
- `tests/ui.test.ts` checks token handling, API calls, downloads, and UI behavior.
- `tests/server.test.ts` checks lifecycle handling, component headers, duplicate authorization
  rejection, and log redaction.

See [EVIDENCE.md](./EVIDENCE.md) for sanitized developer-workspace proof and its limits.

## Production prerequisites

This repository has no remote, deployment target, or Marketplace publication target. Developer
proof is not production proof. Before a production release, provide all of the following:

- A Git remote and target branch.
- A production HTTPS origin and an exact parent-origin design for every supported Clockify app,
  region, and custom subdomain.
- Durable SQLite storage and encryption-key backup and restore proof.
- A one-replica deployment design, production secrets, and a production Clockify installation.
- An explicit Marketplace publication target.

Create a separate production release plan after these prerequisites are available.
