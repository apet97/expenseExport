# Timesheet & Expense PDF Export

This repository contains the verified Clockify add-on foundation. It is not the finished PDF
export product. The manifest, lifecycle handlers, encrypted installation store, component shell,
and developer-environment gates are complete.

## Current scope

- Clockify manifest schema 1.5.
- Standard plan.
- Admin-only `approvals.tab` and `sidebar` components.
- Exactly five read scopes: approvals, time entries, expenses, users, and workspace.
- Signed install, status-change, delete, and component requests.
- AES-GCM encryption for installation tokens at rest.
- SQLite installation state and a database health check.
- A small iframe shell that removes `auth_token` from its visible URL.

The export data layer, PDF renderers, and export controls are not implemented.

## Requirements

- Node.js 22.13 or later in the Node.js 22 release line.
- An HTTPS public origin for Clockify callbacks.
- One application replica for the current SQLite design.

## Configuration

| Variable | Required | Purpose |
|---|---|---|
| `PUBLIC_BASE_URL` | Yes | HTTPS origin for this server. |
| `CLOCKIFY_PARENT_ORIGIN` | Yes | Clockify origin that can embed the component. |
| `PORT` | No | Server port. Default: `8790`. |
| `ADDON_KEY` | No | Add-on key. Default: `approval-pdf-export`. |
| `DATABASE_PATH` | No | SQLite path. Default: `var/app.sqlite`. |
| `TOKEN_ENCRYPTION_KEY_HEX` | Production | A 32-byte key as 64 hexadecimal characters. |
| `LOG_LEVEL` | No | `debug`, `info`, `warn`, or `error`. |

In development, the server creates `var/key.hex` when no encryption key is set. Back up the key
and database together. If the key is lost, reinstall the add-on.

## Local checks

```sh
npm ci
npm run typecheck
npm test
npm run build
```

Start the server only after you set the two required origins:

```sh
npm start
```

## Evidence and next work

See [EVIDENCE.md](./EVIDENCE.md) for the sanitized gate results and remaining limits. Continue
with PASS-02 in `/Users/15x/Downloads/expenseExport-IMPLEMENTATION-PLAN.md`. Do not claim a
working export until the data, PDF, route, UI, and final product-PDF gates pass.
