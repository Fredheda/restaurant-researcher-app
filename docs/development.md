# Development

Run the frontend from `frontend/` and the backend from `backend/`. The header search, the save buttons and the ratings call the backend through the `/api/*` proxy (`frontend/app/api/[...path]/route.ts`); the chat calls the agent through `/api/copilotkit`. The frontend needs no environment variables to start; without `API_URL` a search answers "Search is unavailable right now"; see the web variables below.

## Prerequisites

- Node 26 with npm 12.2.2. The Docker image and CI both use these versions (`npm install -g npm@12.2.2`).
- `./scripts/ci-local.sh` stops at once with another Node major or npm version; it reads both from `frontend/Dockerfile` (`scripts/lib/toolchain.sh`). With Node 22 and npm 10, `npm ci` fails with a misleading "Missing: zod@3.25.76 from lock file".
- Cloud Claude Code sessions use the personal environment `restaurant-researcher-app`: its setup script installs these versions, Poetry, actionlint and gitleaks and allows `cdn.playwright.dev` for the browser download. The default environment has Node 22 and cannot download the browser.
- For the backend: Python 3.13 and Poetry 2.

## Backend

One FastAPI codebase and image for two apps. `APP_ROLE=api` serves `/api/searches` (Google Places search with FSA hygiene ratings, cached) and its events stream; a query that Google answers only with areas is searched again as "restaurants and bars in <query>"; `APP_ROLE=agent` serves the LangGraph agent over AG-UI at `/agent/restaurant_researcher`. Both serve `/health`.

A hygiene rating is kept for 30 days. A lookup the FSA refuses or that fails is logged as `hygiene lookup failed: <reason>`, never stored as "not rated", and tried again after 5 minutes by the next search that returns the place or by Refresh; after a 403 or 429 no lookup is sent for 5 minutes. The name rules are in `backend/app/places/fhrs.py`.

```bash
cd backend
poetry install
poetry run pytest -q && poetry run ruff check . && poetry run ruff format --check . && poetry run pyright
```

The tests are offline: Google, the FSA API, TfL, the database and the model are fakes passed to `create_app`.

To run an app locally, put the variables in your shell (never in the repo). `backend/app/config.py` reads them once at startup and stops with the missing name.

| Variable | Needed by | Meaning |
|---|---|---|
| `APP_ROLE` | both | `api` or `agent` |
| `GOOGLE_PLACES_API_KEY` | both | Places API (New) key; the agent runs the search in-process |
| `OPENAI_API_KEY` | agent | model key |
| `OPENAI_MODEL` | agent, optional | model name; the default is in `config.py` |
| `TFL_MCP_URL`, `TFL_MCP_KEY` | optional | origin of the tfl-mcp server and its key; the key is required when the address is set. Unset: the app runs and `/api/journeys` answers `503` |
| `SQL_SERVER`, `SQL_DATABASE` | optional | Azure SQL cache and user store (schema `rr` in a deployed app, `rr_dev` with `APP_ENV=local`; outside a deployed app they are refused without `APP_ENV=local`); unset means in memory |
| `AZURE_CLIENT_ID` | deployed only | managed identity for SQL; unset means `az login` |
| `APP_ENV` | optional | `local` is for local runs: a request without the Easy Auth headers becomes a fixed dev user and, with `SQL_SERVER` set, every read and write goes to schema `rr_dev`, never `rr`. Refused in a deployed app (`CONTAINER_APP_NAME` or `AZURE_CLIENT_ID` set) |

Web app (read at runtime by `frontend/app/api/[...path]/route.ts` and `frontend/app/api/copilotkit/[[...slug]]/route.ts`):

| Variable | Meaning |
|---|---|
| `API_URL` | origin of the api app (a path in it is ignored), for example `http://127.0.0.1:8000`. Unset or not http(s): `/api/*` answers 503. Deployed: the api's internal **https** address (with `allowInsecure` off, an `http://` call inside the environment is answered with a redirect, which the proxy turns into 502), set by `infra/main.bicep` |
| `ALLOW_ANONYMOUS` | `true` lets a request without Easy Auth headers through, only when `API_URL` is loopback (local runs, where there is no Easy Auth). Never set it in a deployed app: it has no effect there, and the proxy answers 401 without a signed-in principal. It applies to the api proxy only: `/api/copilotkit` has no local switch, so a local run of the chat needs the principal headers added by a forwarder on 127.0.0.1 |
| `AGENT_URL` | origin of the agent app (a path in it is ignored), for example `http://127.0.0.1:8001`. Unset or not http(s): `/api/copilotkit` answers 503. Deployed: the agent's internal **https** address, set by `infra/main.bicep`. The runtime keeps conversations in memory (at most 200 threads, 20 runs per thread, 64 MiB): they start fresh after idle, and the web app must stay at one replica. The 200 threads are one budget shared by all users: one approved user can evict another's conversation |

```bash
APP_ROLE=api APP_ENV=local GOOGLE_PLACES_API_KEY=... poetry run uvicorn app.main:app --port 8000
curl -s localhost:8000/api/searches -H 'content-type: application/json' -d '{"query":"best ramen near Soho"}'
```

A local run with the database uses `rr_dev`, built once by the owner (`./scripts/apply-schema.sh --dev`). With `SQL_SERVER`, `SQL_DATABASE` and the Places key in the shell, after `az login`, from `backend/` (on macOS the SQL driver needs Homebrew OpenSSL, hence the variable and the direct `python`):

```bash
APP_ROLE=api APP_ENV=local DYLD_LIBRARY_PATH="$(brew --prefix openssl@3)/lib" \
  .venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

and from `frontend/`: `API_URL=http://127.0.0.1:8000 ALLOW_ANONYMOUS=true npm run dev -- -H 127.0.0.1 --port 3000`.

With the in-memory store, a search the agent ran is not visible to a separate local api process.

A paused serverless database fails or times out the first connect while it resumes (error 40613 or a connection timeout; generally under a minute). The backend retries only the connect, up to 5 attempts with waits of 3, 6, 12 and 15 seconds (36 seconds of waiting, plus the driver's login timeout for each failed attempt: about 15 seconds, the ODBC default, not measured for this driver), and only for a driver `OperationalError` whose text is not `Invalid authorization specification` or `Server rejected the connection` (wrong login, missing database or access: never retried). Queries are never retried. Each retry logs the attempt number and the exception class. A search's database reads give up after 1 second and the answer comes from Google; saving a search for the agent and reading a search back by id can wait up to 20 seconds, while the background save of a search has no limit of its own. A failed write of the signed-in user is tried again on the next request. The schema tool (`./scripts/apply-schema.sh`) uses the same rule for its own connect retry (8 attempts, 15 seconds apart): it retries any driver `OperationalError` except the two configuration errors, and prints `database is resuming, attempt N/8` for each retry.

Saved places ("Want to try"): `GET /api/bookmarks` returns the signed-in user's saved places as cards, newest saved first; `POST /api/bookmarks` with `{"placeId": "...", "saved": true|false}` saves or removes one place (idempotent; `404` for a place no search has returned yet, `503` when the database fails or does not answer within 20 seconds). While the list answers `503`, the page says "Waking up your saved places…" and loads it again 3 seconds after each `503`; it starts no new load once 90 seconds have passed since the first, then shows the error with "Try again". The list is private to the user and kept in `rr.bookmarks` (`backend/sql/004_bookmarks.sql`, which also grants the backend identity `DELETE` on that table). Run `./scripts/apply-schema.sh` before deploying a backend that serves it: without the table both routes answer `503`. A save first waits for the background saves of searches in the same process, so a tap right after a search finds its place row; while the database resumes after a pause, a save therefore waits for it (the connect retry, about 36 seconds of waits plus each attempt's login time), then up to 20 seconds for the store; the web app gives up after 60 seconds and rolls the button back, and the write still lands. A call answered `503` after the limit may still be written later by its thread; the page shows the server's list again on its next load. `POST /api/bookmarks/refresh` with `{"placeId": "..."}` fetches one saved or visited place from Google Place Details again and returns `{"place": card}` (`404` unless the user has saved or visited it, `503` when Google or the database fails); each call is billed. A card whose photo lookup failed carries `"photoUnavailable": true` instead of `photo`, so a refresh keeps the photo already shown; the api logs `photo lookup failed: <reason>` (for a refusal, the HTTP status) and asks Google for that photo again after 5 minutes.

Visits: `GET /api/visits` returns the signed-in user's visits with their dishes and cocktails, latest visit date first; `GET /api/visits/places` returns the visited places as cards and makes one Google photo call per card whose photo is not cached. `POST /api/visits` with `{"isNew": true|false, "visit": {...}}` creates or replaces one visit; the fields are listed in `backend/app/api/visits.py`, and every one must be present, `null` where empty. The browser makes the visit's UUID and sends `isNew: true` with every attempt to save a new visit: a retry after a `503` creates or updates the same visit. A save or delete answered `503` after the time limit changes nothing later: its thread rolls back (only a commit under way at that moment, or a request the web proxy gave up on with `502`, can still land). Two saves of the same new visit at once can give one of them a `503`; its retry replaces the visit. A new visit also takes the place off "Want to try", in the same transaction. An edit (`isNew: false`) leaves that list alone and answers `404 {"error": "not found"}` when the visit is gone. `POST /api/visits/delete` with `{"id": "..."}` deletes one visit and may be repeated. All four routes answer `503 {"error": "visits unavailable"}` when the database fails or does not answer within 20 seconds. Visits are private to the user and kept in `rr.visits` and `rr.visit_items` (`backend/sql/006_visits.sql`, which also grants the backend identity `DELETE` on both). Without these tables the four routes answer `503`; refreshing a saved place still works.

The page loads the visits beside the saved list, with the same waiting and the same "Try again", and the cards of "Been" once that tab is opened and a card is missing. Saving or deleting a visit is repeated 3 seconds after each `502` or `503`, always with the same id. The form, or the delete question, is locked until that has succeeded or failed; after 90 seconds the page gives up, also on a request that was never answered, and the form offers "Save again".

Journeys: `POST /api/journeys` with `{"placeId": "...", "startId": "..."}` returns `{"journey": {...}}`, the shortest TfL route to a place in the shape of `Journey` in `frontend/app/types.ts`. `startId` is a TfL station id, by default Canary Wharf. The answer is `404` for a place no search has returned or that has no location, and `503` when TfL gives no route in time. The api asks the tfl-mcp server, at most 4 calls at once and 20 seconds each, and gives up after 40 seconds including the wait for a free slot. It keeps a route for 10 minutes in memory and keeps no failure. A failure is logged as `journey failed: <reason>`, without the server's address. The page does not show journeys yet (RR-26).

Google's rules for showing Places data without a map: cards, the detail view and compare say "Google Maps", and a card photo names its author (`app/google-attribution.tsx`). A photo cached before `backend/sql/005_photo_credit.sql` has no author and is not shown until the place is fetched again. Apply the schema (`./scripts/apply-schema.sh`, `--dev` for local runs) before deploying or running a backend that reads these columns: without them the saved list fails and searches bypass the cache.

The schema scripts in `backend/sql/` are idempotent and applied by the owner before the first deploy with `./scripts/apply-schema.sh`: it needs `az login`, `SQL_SERVER` and `SQL_DATABASE` in the shell and the caller's IP on the SQL server firewall, and on macOS Homebrew OpenSSL (`brew install openssl@3`; the script checks that its `lib/libssl.3.dylib` exists, sets `DYLD_LIBRARY_PATH` to that folder for the one run of the virtualenv's Python, and stops with one line naming `brew install openssl@3` when it is missing: the SQL driver opens OpenSSL by a fixed path under a Homebrew folder that no longer holds openssl@3, and macOS drops `DYLD_*` variables when poetry's launcher starts, so the script does not go through `poetry run` there); `--dry-run` and `--check` need none of them, and `--verify` only reads. `003_backend_identity.sql` and the grants in `004_bookmarks.sql` and `006_visits.sql` need the signed-in user to be the server's Microsoft Entra admin. The apps never run DDL. With `--dev` the same scripts build `rr_dev` for local runs, without any grant, and `--verify --dev` fails if anyone has been given access to it.

## Install and run

```bash
cd frontend
npm ci
npm run dev        # http://localhost:3000
```

`npm run dev` and `npm run start` listen on 127.0.0.1 only. For another port: `npm run dev -- --port 3001`. Started by an AI agent, `next dev` keeps a block of its own in `frontend/AGENTS.md`; commit that block when it changes.

The chat needs the agent app on `AGENT_URL` and the principal headers, which a forwarder on 127.0.0.1 must add (see `ALLOW_ANONYMOUS` above). Without them the panel says "The assistant is unavailable"; the rest of the page works.

## Checks

```bash
npm test               # vitest, jsdom
npm run lint
npx tsc --noEmit
npm run build
npm run e2e            # Playwright (Chromium) against the production build; run `npm run build` first
```

A 360 px browser test (`e2e/mobile.spec.ts`) guards the phone layout.

The browser tests (`frontend/e2e/`) serve `.next/standalone` laid out as the Docker image does, beside a fake api (`frontend/e2e/fake-api.mjs`, port 3918, override with `E2E_API_PORT`) and a fake agent (`frontend/e2e/fake-agent.mjs`, port 3919, override with `E2E_AGENT_PORT`), and need no network. First run: `npx playwright install chromium`. Where that download is blocked, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` to an installed Chromium headless shell: the tests use it, and `./scripts/ci-local.sh` skips the download. A full Chrome build fails the "no errors" test, because it asks for a favicon the app does not have. A failed run leaves a report in `frontend/playwright-report/`.

`./scripts/ci-local.sh` runs the deploy-script and supply-chain tests, the backend checks and all of the above in CI order (plus `actionlint` when installed) and stops at the first failure.

GitHub Actions (`.github/workflows/ci.yml`) runs the same checks on every pull request, never on a push to `main`, and never builds an image.

- A draft PR runs `changes`, `backend` and `checks` (deploy-script tests, supply-chain guard, vitest, lint, `tsc`).
- `build` (production build plus the browser tests) and the AI review run once the PR is ready.
- A PR that changes only `*.md` files or `docs/` skips `backend`, `checks` and `build`.

`.github/workflows/claude-review.yml` is a comment-only AI review of every push to a ready PR, ending with an advisory `Verdict:` line. A test that fails the "Test value" rule in `AGENTS.md` is an open finding. Of the bot PRs it reviews only those by Devin and Claude. The owner can request a review with `@claude`.

`.github/workflows/security.yml` adds secret scanning (`gitleaks`) and workflow linting on every pull request, both blocking, plus a weekly dependency audit (`npm-audit`, also startable by hand from the Actions tab) that runs `scripts/audit-gate.mjs`. If it fails, open the run under Actions > Security: bump the vulnerable dependency, or, when the output says the exception is no longer needed, remove the exception; there is no PR to block, so the failure is the alert. There is no CodeQL and no audit of the backend packages. Locally: `gitleaks git . --redact`, `actionlint`.

`next-env.d.ts` and `*.tsbuildinfo` are generated and gitignored.

## Dependencies

- **Updates:** Dependabot opens monthly PRs, grouped per ecosystem (`.github/dependabot.yml`). npm, pip, Node-image and Python-image majors and the Python minor are ignored there and done by hand; GitHub Actions majors arrive as separate PRs. Security updates come from the repo settings and open at once.
- **Cooldown:** `frontend/.npmrc` and `backend/poetry.toml` make npm and Poetry resolve only versions that are at least 14 days old, the same window as Dependabot. `npm ci` and `poetry install` are not affected: they install what the lockfiles name.
- **A security fix younger than 14 days** is taken only on the owner's yes for that package and version, with a one-off command and no committed exclusion: `npm install <package>@<version> --min-release-age-exclude=<package>` or `POETRY_SOLVER_MIN_RELEASE_AGE_EXCLUDE=<package> poetry update <package>`.
- **Exact pins:** Poetry is pinned in `.github/workflows/ci.yml` and `backend/Dockerfile` (bump both together), pip in `backend/Dockerfile`. Only the image install also applies the 14-day window to Poetry's own dependencies. GitHub Actions are pinned by commit with the release as a comment; Dependabot updates them.
- **`mcp`:** stays below 2 while tfl-mcp does (`mcp` 2 also brings a second HTTP library).
- **Docker images:** every `FROM` line and every `docker run` image in a workflow carries its digest after the tag (`image:tag@sha256:<64 hex>`), so a moved tag cannot change what runs. Dependabot bumps the `FROM` digests. The gitleaks and actionlint images in `.github/workflows/security.yml` are bumped by hand: look up the new tag's digest (`docker buildx imagetools inspect <image>:<tag> --format '{{.Manifest.Digest}}'`) and edit that one line.
- **One Node major:** the `frontend/Dockerfile` stages, every `node-version` in the workflows and the `@types/node` range use the same Node major; bump them together.
- **Override:** `frontend/package.json` overrides `iconv-lite` to 0.7.3: 0.6.3 (pulled in by `jsdom` through `whatwg-encoding`) ships an `.idea` folder that a sandboxed `npm ci` cannot write. Drop the override when `whatwg-encoding` no longer pins 0.6.3.
- **CopilotKit overrides:** `frontend/package.json` pins `zod` 4.6.7 under `@copilotkit/runtime` and 3.25.76 under `@a2ui/web_core`, `undici` to 6.29.1 (a pulled-in 5.29.0 has many advisories fixed in 6.x) and `graphql-scalars` to 2.0.1 (GHSA-x8rm-f576-gq67). Remove an entry when CopilotKit's own ranges clear the advisory: delete it, run `npm install`, then the audit check below.
- **Accepted advisory:** `scripts/audit-gate.mjs` accepts GHSA-mrhx-c7xc-m3w5 (zod below 4.6.6) on `node_modules/@a2ui/web_core/node_modules/zod` and `node_modules/@copilotkit/a2ui-renderer/node_modules/zod`, and on the ten packages it propagates to (`@a2ui/web_core`, `@copilotkit/a2ui-renderer`, `@copilotkit/channels-core`, `@copilotkit/channels-intelligence`, `@copilotkit/channels-slack`, `@copilotkit/channels-teams`, `@copilotkit/core`, `@copilotkit/react-core`, `@copilotkit/runtime`, `@copilotkit/web-inspector`), by owner decision (RR-80 added the `channels-*` packages and `runtime`, which CopilotKit 1.90 brought in). It fails on any other high or critical advisory, including one on a propagated package, and fails when the exception is no longer needed: then delete the constants in the script and this bullet.
- **Audit check:** from the repo root, `(cd frontend && npm audit --omit=dev --json > "$TMPDIR/audit.json"); node scripts/audit-gate.mjs "$TMPDIR/audit.json"` (npm exits 1 on any finding, so ignore its exit code); `./scripts/tests/test-audit-gate.sh` tests the gate offline.
- `scripts/tests/test-supply-chain.sh` fails the PR when one of these rules is broken.

## Making a change

1. Work on a branch (in this workspace, in your own git worktree).
2. Run `./scripts/ci-local.sh` until it is green.
3. Commit, push the branch and open a draft pull request (`gh pr create --draft`). When it is green locally, run `gh pr ready`: the build and the AI review (`.github/workflows/claude-review.yml`) then run on the PR. Where `gh pr` is refused, as in cloud Claude Code sessions, use the REST API (`gh api repos/{owner}/{repo}/pulls`).
4. After the PR is merged, the owner deploys with the **Deploy** button: see [deployment/](../deployment/README.md).
