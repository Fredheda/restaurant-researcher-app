# AGENTS.md

Website for the `restaurant-researcher` skill: venue research as a card board with a chat. The repo is public; the deployed app is private behind Entra Easy Auth.

## Layout

- `frontend/`: Next.js app and its two proxies. Read `frontend/AGENTS.md` before changing it.
- `backend/`: FastAPI, one codebase and image for two apps. `APP_ROLE=api` serves search and bookmarks, `APP_ROLE=agent` serves the LangGraph agent over AG-UI.
- `backend/app/main.py`: `create_app(role, services, graph)` is the factory, `app_from_env()` builds it from the environment. Startup calls no remote service.
- `infra/` (Bicep), `scripts/` (build, deploy, access), `deployment/` (how to run them).

| Topic | Doc |
|---|---|
| Overview | `README.md` |
| Local setup, environment variables, checks, CI, dependencies | `docs/development.md` |
| Deploy, rollback, auth, user approval | `deployment/README.md` |
| Credential expiry | `deployment/expirations.md` |

## Commands

```bash
cd frontend && npm ci && npm run dev       # http://localhost:3000
cd frontend && npm test && npm run lint && npx tsc --noEmit && npm run build && npm run e2e
cd backend && poetry install && poetry run pytest -q && poetry run ruff check . && poetry run ruff format --check . && poetry run pyright
./scripts/tests/test-deploy-scripts.sh     # deploy scripts against a fake az
./scripts/tests/test-supply-chain.sh       # dependency rules
./scripts/ci-local.sh                      # all of the above in CI order
```

- `npm run e2e` tests the production build: run `npm run build` first.
- Use Node 26 with npm 12.2.2, as CI and `frontend/Dockerfile` do.

## Changes production or live data: only on the owner's yes

- `gh workflow run deploy.yml` and `./scripts/ship.sh` deploy code; `./scripts/redeploy.sh` rolls the apps to an existing image; `./scripts/build-push.sh` runs a billed build in the shared registry and moves `:latest`.
- `gh workflow run deploy-infra.yml` and `./infra/deploy.sh` change the Container Apps.
- `./scripts/apply-schema.sh` writes to the live database. Only the owner runs it, with their own `az login`; agents run only `--dry-run` and `--check`, which are offline.
- `./scripts/approve-user.sh`, `setup-easyauth.sh`, `setup-github-deploy.sh` and `setup-acr-purge.sh` change access, secrets or the registry.
- A merge deploys nothing, and every run of the two deploy workflows waits for the owner's approval.

## Security invariants

- Keep emails and Azure tenant, subscription and client ids out of the repo, PR text and logs: all three are public here.
- Easy Auth stays on for the whole web app, never excluding `/api/*`, and the api and agent apps stay on internal ingress: all three trust the `x-ms-client-principal-*` headers.
- Both web proxies drop every client header except content type, accept and the Easy Auth principal, so a client cannot pass its own credentials to the internal apps.
- `ALLOW_ANONYMOUS` works only when `API_URL` is loopback, so it cannot open a deployed proxy.
- Error text from the agent, Google, the FSA or the database never reaches a client or a log: it can carry keys, addresses or server names.
- Agents and the apps never run DDL, and the backend identity has no right to.

## Gotchas

- `AGENT_NAME` in `backend/app/agent/server.py`, `AGENT_ID` in `frontend/app/agent.ts` and the CopilotKit provider's `agent` prop must be equal.
- `frontend/app/types.ts` (`PlaceResult`) is the contract of the cards that `backend/app/places/service.py` builds: change both together.
- **Deploy** fails while one of the three container apps is missing. Azure reports that as `AuthorizationFailed`, not as "not found". The order of a first rollout is in `deployment/README.md`.
- The web app must stay at one replica: the CopilotKit runtime keeps conversations in its memory.
- Local runs with a database use the schema `rr_dev`, never `rr`: set `APP_ENV=local`.
- Backend tests are offline: pass fakes to `create_app`, never call Google, the FSA, the model or a database.
- `scripts/rules/` and the CI job `rules`, which the shared rules name, do not exist here yet.

<!-- shared:start -->
## Shared rules (identical in every repo; never edit here)

Copied from the owner's template. The `shared-block` rule fails CI when this block differs from it.

- **Ownership:** keep the code maintainable, secure and free of bugs and duplication. Fix tech debt you meet in the files you touch.
- **Tickets:** work only the ticket assigned to you; one ticket is one PR. `In Progress` from start until merge, `Done` after merge and cleanup.
- **Jira comments:** 1 or 2 short bullets, only for a decision, a question, a blocker, an approval or review verdict, a PR link, a deploy run id, what shipped, or where you stopped mid-work. Start with your agent name, such as `[Claude Coding Agent]` or `[Devin Coding Agent]`. Detail goes in the PR or spec.
- **Questions for the owner:** one exact question on the ticket; keep working on what does not depend on it.
- **Git:** work on a feature branch. Never push to `main`, force-push, rebase or reset a shared branch, or delete a branch you did not create. Commit messages: 2 lines at most, no trailer. PR titles and descriptions never mention Claude Code or link a session.
- **Merging:** workers never merge, approve or review. Hand over the PR URL and wait.
- **PR size:** at most 25 changed files and 5000 changed lines (lockfiles, fixtures, generated files and `docs/` excluded). Only the owner sets the label `size-override`.
- **PR flow:** open a draft, run `scripts/ci-local.sh` until it passes, then wait for CI, the security checks and the automated review, and fix or answer every comment. A visible change carries a screenshot or short video when you cannot offer a local run.
- **Tests first:** run each behaviour's failing test before the code. Each test must catch a bug no other test catches; remove one that does not. Prove a removal once in the PR description, not with a test. Tests that something is refused stay.
- **Comments in code:** the default is none. Keep one only for a reason the code cannot show (a constraint, a security reason, a workaround with its source). In every file you edit, delete the others and redundant tests, in a separate commit. If a file's comment count grows, the PR description needs a line `Comments: <path>: <reason>`.
- **Specs and plans:** a non-trivial ticket has a spec in `docs/specs/` and a plan in `docs/plans/` (`YYYY-MM-DD-slug.md`, same slug), merged as a docs-only PR before the code. Never move a merged one; the code PR sets `Status: done (PR #n)` in its header.
- **Nothing sensitive in the repo:** no secret, key or `.env` file, here or on a ticket. No Azure resource, subscription, tenant or client id, non-public host or open weakness; those go on the ticket only.
- **Dependencies:** only the repo's package manager, inside the repo. Never relax the 14-day release cooldown.
- **Deploys and cloud changes:** only on the owner's explicit yes for that one run. Never approve a waiting deployment.
- **Machine-checked rules:** `scripts/rules/run.sh` runs them, locally and in CI. Fix what a rule reports; never bypass or weaken it.
- **Docs:** every PR updates the docs it makes untrue. Edit `AGENTS.md`; `CLAUDE.md` only imports it.
<!-- shared:end -->
