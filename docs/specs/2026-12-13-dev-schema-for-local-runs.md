# A dev schema for local runs

- **Ticket:** RR-84
- **Repo:** `restaurant-researcher-app`
- **Tier:** non-trivial (auth switch and database)
- **Status:** draft, waiting for specialist approval
- **Date:** 2026-12-13
- **Plan:** `../plans/2026-12-13-dev-schema-for-local-runs.md`
- **Schematic:** `../plans/diagrams/2026-12-13-dev-schema-for-local-runs.mmd`

## TL;DR

- A local run with `APP_ENV=local` reads and writes only schema `rr_dev` in the existing database, with the fixed dev user. Every other run uses `rr`, as today.
- One switch, no new setting: there is no schema variable that a deployed app could set.
- `rr_dev` is built from the same SQL scripts with `./scripts/apply-schema.sh --dev` (owner). No grant is given to anyone.
- Cost: no new resource. Deployed apps: no change in behaviour, no deploy needed for this.

## Problem

There is one database for the live site and for local runs. `APP_ENV=local` is refused when SQL is set, so a complete local run needs a header that only Easy Auth adds, and would write rows into live data. The owner chose a dev schema in the existing database over a second database.

## Decision

1. **The switch is `APP_ENV`.** `local` selects `rr_dev`; anything else selects `rr`. Each SQL store takes the schema as a required argument, so a store cannot be built without choosing one.
2. **`APP_ENV=local` is now allowed with SQL, and refused in a deployed app:** when `CONTAINER_APP_NAME` (set by Azure Container Apps itself) or `AZURE_CLIENT_ID` (set by `infra/main.bicep`) is present. This replaces "refused when `SQL_SERVER` is set" as the guard on the dev user.
   **Outside a deployed app the database settings are accepted only with `APP_ENV=local`** (owner decision): without `CONTAINER_APP_NAME`, `SQL_SERVER` and no `APP_ENV=local` is refused. `AZURE_CLIENT_ID` does not count here, because a laptop may set it. No local app run can reach `rr`; the schema tool reads its own settings and is unaffected.
3. **One set of SQL scripts.** `--dev` renames `rr` to `rr_dev` and drops every batch that contains `GRANT`, `DENY`, `REVOKE`, `CREATE USER` or `ALTER ROLE` anywhere, or names the apps' identity. A new table therefore reaches both schemas from one script. The three index guards are scoped to their table; today they match the index name anywhere, so `rr_dev` would get no indexes.
4. **Who may touch `rr_dev`:** only the database's administrators (the owner's Entra login). No grant, to the apps' identity or anyone else. `./scripts/apply-schema.sh --verify --dev` looks at every database principal and fails on a grant on `rr_dev` or one of its objects, a database-wide permission other than `CONNECT` and `VIEW ...`, or a role other than `db_owner` (whose members are administrators and are printed). It also fails when `rr_dev` has no tables. `--dev` runs the same access check after it applies.
5. **Deployed apps cannot select the dev schema**, three ways: the configuration is refused there; `infra/main.bicep` sets no `APP_ENV` (no change); and the apps' identity has no right on `rr_dev`, so even a changed configuration could read and write nothing.

## What protects the live rows

The code, not the database. A local run connects with the owner's login, which is an administrator and can reach `rr`. The protection is that a local app starts with the database only in local mode, every query takes its schema from the one switch, and a test runs every SQL store method and fails if a statement names the other schema.

Rejected:

- A second database: its own cost (the owner's choice).
- Impersonating a restricted database user on each local connection (`EXECUTE AS`): would let the database enforce it, but how that behaves with the driver's connection pooling is not verified, and it adds a moving part for a risk the test covers.

## Owner steps (once, after the code PR merges)

With `SQL_SERVER` and `SQL_DATABASE` in the shell, `az login`, and your IP on the SQL server firewall: `./scripts/apply-schema.sh --dev`, then `./scripts/apply-schema.sh --verify --dev` (no access rows except `db_owner` members, five tables). The live schema is not touched.

## Deploying gates

Auth: none new. Data: the same database, one new schema. Subdomain, external keys, MCP: none. No Bicep change, no new identity, no new grant.

## Effects to know

- `rr_dev` has its own place cache, so a local search does not reuse what the live site cached and may repeat a Google call.
- A local run wakes the database like any visit does.
- A local run without `APP_ENV=local` but with SQL settings does not start: the settings are refused.
- A local run covers search and saved places, not the chat: `frontend/app/api/copilotkit` answers `401` without the sign-in header, also with `ALLOW_ANONYMOUS`.
- The local run of the saved-places PR (#99) needs this change on its branch (a merge of `main` into it) before it starts.

## Not verified here

Nothing was run against Azure. The dev batches and the `--verify --dev` query are checked offline only; the owner's two commands above are their first live run.

The deployed apps now refuse to start without `CONTAINER_APP_NAME`. Microsoft Learn documents it, and its presence in the two apps is first proved by the next Deploy's health check. A revision failing with "SQL_SERVER needs APP_ENV=local outside a deployed app" means it is missing; the previous revision keeps serving.

## Live check (owner)

Start a local run with `APP_ENV=local`, search, tap Save. Then `./scripts/apply-schema.sh --verify --dev` shows rows in `rr_dev`, and `./scripts/apply-schema.sh --verify` shows the same `bookmarks` count in `rr` as before the run.
