# Bookmarks: a private "Want to try" list

- **Ticket:** RR-79 (holding ticket; the phase tickets replace it once this spec is approved)
- **Repo:** `restaurant-researcher-app`
- **Tier:** non-trivial (schema, API and UI); the specialist approves spec and plans
- **Status:** approved by the specialist (RR-79 comment 12447), conditional on the owner's answers to Q1 to Q3, which came back as recommended (2026-12-12)
- **Date:** 2026-12-08
- **Plans:** `../plans/2026-12-08-bookmarks-backend.md` (PR 1), `../plans/2026-12-08-bookmarks-frontend.md` (PR 2); PR 3 (refresh of stale saved places) is planned only after question Q1 is answered. PR 3 became manual: [refresh by button](2026-12-13-saved-place-refresh.md) replaces the automatic refresh described below
- **Schematics:** `../plans/diagrams/2026-12-08-bookmarks-backend.mmd`, `../plans/diagrams/2026-12-08-bookmarks-frontend.mmd`

## TL;DR

- **What the owner asked for** (RR-79 comments 12395, 12401, 12404; "682 yes"): a list of places he wants to try, which he scrolls through; a save toggle on each card and in the detail overlay (one tap saves, another removes), working on results and on the list itself; a "Want to try (n)" tab on the board next to the results, newest saved first, the usual cards; private per user and the same on every device; no filters, map, sharing, notes or several lists. Leaving the list when a place is rated comes with RR-25, not here.
- **How:** one table `rr.bookmarks` (user, place, time saved); two api routes (`GET` the list as cards, `POST` save or remove); a tab and two buttons in the existing board. Cards come from the shared place rows, so menu highlights from RR-27 will appear on saved cards later.
- **Three PRs, one concern each:** (1) schema, store and api (backend only); (2) tab and buttons (frontend only); (3) refresh of saved places whose Google data is older than 30 days, after question Q1.
- **Owner actions:** merge; run `./scripts/apply-schema.sh` (applies `004_bookmarks.sql`) **before** the Deploy that carries PR 1; then `--verify`; one live check after the deploy (below).
- **Cost:** the saved list adds Google photo lookups (about $7.00 per 1,000 above 1,000 free a month); see "Cost". PR 3 would add Place Details calls (priced in its own plan).
- **Questions before approval:** Q1 stale places, Q2 photos on the saved list, Q3 the `DELETE` grant. All three are at the end.

## Decisions

1. **Storage: one table, three columns.** `rr.bookmarks (user_id, place_id → rr.places.id, saved_at)`, primary key `(user_id, place_id)`, index `(user_id, saved_at DESC)`. No foreign key to `rr.users`: the user row is written in the background and may not exist yet (`rr.searches` is the same). Browser storage was ruled out by the owner's design (the list must follow him across devices).
2. **Removing a bookmark deletes the row**, which needs the one right the backend identity lacks: `003` grants `SELECT, INSERT, UPDATE` on schema `rr`, no `DELETE`. `004_bookmarks.sql` adds `GRANT DELETE ON OBJECT::rr.bookmarks` for that identity, on this table only (Q3). `apply_schema.py --verify` checks schema-level rights only and does not see it; the live check below does.
3. **API.** `GET /api/bookmarks` returns `{places: [card, ...]}`, newest saved first. `POST /api/bookmarks` with `{placeId, saved}` (`saved` a strict boolean) sets the state and is idempotent: saving a saved place keeps its original time, removing an unsaved place is fine. Answers: `200 {placeId, saved}`; `404 {error: "unknown place"}` when saving a place the store has never seen; `422` for a bad body; `503 {error: "bookmarks unavailable"}` when the database fails or does not answer within 20 seconds (`Services.bookmark_timeout_s`: the new store does not go through `TimeoutCache`, so a paused database that is still resuming would otherwise hold the request until the web proxy's 60 s limit); `401` without a principal, as everywhere. A single `POST` with a flag, not `PUT` and `DELETE`: the web proxy answers only `GET` and `POST` on purpose (its test "exports GET and POST only"), and widening it is a security decision this feature does not need.
4. **A save waits for the search's own save.** A search stores its place rows in the background (`SearchService`); a tap right after the answer would otherwise find no row and answer 404. The route calls `services.search.drain()` first (it waits for pending background saves of this process; there is one replica). A test with a slow cache proves it and fails without the call. `drain()` sits outside the 20 s store limit (decision 3), so a save can take about 40 s in the worst case (up to 20 s for the search's own save, then up to 20 s for the store); it must not be wrapped in `wait_for` without `asyncio.shield`, because cancelling it would cancel the pending search saves.
5. **Cards** are built by the search service from the stored place rows (`SearchService.cards`), so a saved card looks like a result card. The SQL list is one join of `rr.bookmarks` and `rr.places`; the in-memory store (local runs and tests) reads the in-memory place cache.
6. **UI.** `Card` and `DetailOverlay` get an optional save button (`aria-pressed`, a constant label `Save <name> to Want to try`, the visible text `Save`, with a check mark in front and a filled look when saved, so the visible word stays part of the accessible name), shown when the parent passes a handler. A new search, or a place the chat adds, returns the board to the `Results` tab. The board gets two tabs, `Results` and `Want to try (n)`, and an empty state for the list. The page loads the list when it opens and keeps a load state (loading, failed, loaded): while it loads, and after a failed load, the tab reads `Want to try` with no count and the saved tab says "Loading your saved places…" or "Could not load your saved places." with a `Try again` button, never the empty-list text and never a count of 0 (the database pauses after about an hour idle, so the first open of a session often meets a resume and a 503). A list that arrives after the user tapped Save or remove has those taps applied on top of it, so it never undoes them. A tap updates the list at once (optimistic) and puts it back if the api refuses, with a short alert (`save-error`); a second tap on a place whose request is still pending is ignored, because the server could apply the two requests in the other order (a save waits for the search's background save, a remove does not).
7. **Known limits, accepted:** the two seeded demo cards and places added by the stub chat are fixtures, not rows in `rr.places`: saving them answers 404 and rolls back with the alert; they disappear when the chat tickets land. No cross-tab sync; a list changed on another device appears on the next page load. A call answered 503 after the 20 s limit may still be written later by its thread: the page rolled back, the server did not; the next page load (or `Try again`) shows the server's list.
8. **Not included:** sharing, several lists, notes, filters, a map, moving a rated place off the list (RR-25), menu highlights (RR-27).

## PRs, gates and order

1. **PR 1, backend** (`2026-12-08-bookmarks-backend.md`): `004_bookmarks.sql`, `app/store/bookmarks.py`, the two routes, wiring, tests, docs. No behaviour change until the table exists.
2. **Owner gate A (after PR 1 merges, before its Deploy):** run `./scripts/apply-schema.sh` (idempotent; applies `004`), then `./scripts/apply-schema.sh --verify`. Deploying first is safe but the two routes answer 503 until the table exists.
3. **Deploy** of PR 1 (owner's yes for the run, as always).
4. **PR 2, frontend** (`2026-12-08-bookmarks-frontend.md`): merged after PR 1 is deployed, so the buttons have an api to talk to.
5. **PR 3 (Q1):** see below.
6. **Live check, owner, after PR 2 is deployed:** sign in, search, tap Save on a result (the button shows a check mark, `✓ Save`, and the tab count goes to 1); reload the page (the count stays 1; if the database was asleep the tab first reads `Want to try` with no count and "Could not load your saved places.", and `Try again` loads it); open `Want to try`, the card is there; open it, tap `✓ Save` in the overlay (the card leaves the list). On a second device the same list shows.

## Cost

Sources: Google Maps Platform pricing page, `developers.google.com/maps/billing-and-pricing/pricing` (no date shown on the page; read 2026-12-08).

- **PR 1 and PR 2:** no new Azure resource; SQL rows are tiny. Listing the saved places builds cards, and a card's photo address comes from one Google photo call per place (`SearchService._photo`, kept in memory for an hour per process; the app scales to zero, so assume none is kept). The page's price for "Places API Place Details Photos" (Enterprise) is **$7.00 per 1,000 calls above a monthly free cap of 1,000**, shared with every photo call the search makes today.
  - Estimate: calls per month = saved places x times the page is opened. 10 places x 30 opens = 300 calls (inside the free cap if searches use little of it); 20 x 30 = 600; 50 x 30 = 1,500, of which about 500 above the cap = about $3.50. Searches already use photo calls too, so the real margin is smaller than the cap suggests: Cost Management is the check.
  - This is Q2.
- **PR 3 (if approved):** a `Place Details` call per stale saved place per 30 days. The page lists Place Details at Essentials $5.00 (10,000 free), Pro $17.00 (5,000), Enterprise $20.00 (1,000) per 1,000 and bills the highest tier among the requested fields; the card's fields (rating, review count, opening hours, price tier) are Enterprise by the page's field lists, which I could not check line by line (the page was truncated). At 20 places refreshed once a month that is 20 calls, inside every free cap. Exact tiers belong in PR 3's plan.

## Tests

Backend (offline, red first): the in-memory store (newest first, saving again keeps the first time, unknown place, privacy, remove); the routes (card in the list, remove, idempotent remove, the slow-cache wait, 404, privacy between two users, eight invalid bodies, 401, 503 for a failing store and for a store that hangs). Frontend: `bookmarks.ts` (fetch, post, `applyToggle`, `mergeTaps`), card and overlay buttons, the board tabs and their loading and failed states, the page (load, save, remove from the list, rollback on a refused save and on a refused remove, overlay save, a failed first load that is never shown as empty and loads on retry, a save tapped before the list arrived, a second tap ignored while the first is pending, the board returning to Results after a search). Browser test: save, reload, list, remove (the saving test has its own user, because the tests run in parallel against one fake api), plus a 360 px check that the tabs fit.

## Not verified here

- The SQL (`004`, the join, the `MERGE`, the `DELETE`, the grant): there is no database in this work; the owner's gate A and the live check prove it. The existing SQL classes are the same: offline-untestable, checked live.
- The browser test (`bookmarks.spec.ts`): written and linted, not run (the sandbox cannot start Chromium); the PR's `build` job runs it.
- The look of the buttons and tabs on a phone beyond the 360 px width check.

## Risks

- `DELETE` on one table is a new right for the app identity (Q3). The alternative, a `removed_at` column updated with the rights it already has, keeps the least-privilege schema grant but leaves rows behind and a fourth column the owner did not ask for.
- A third copy of the small "run SQL in a thread" helper (`SqlPlaceCache._run`, `SqlUserStore._upsert`, now `SqlBookmarkStore._run`). Extracting it touches SQL classes no offline test covers, so it is left to its own ticket.
- Saved places keep whatever data the place row has; see Q1.

## Questions

Answered by the owner on 2026-12-12 (items 695, 696 and 697), in his words: "695 A yes, 696 C, 697 grant".

- **Q1: A.** A third PR refreshes a saved place older than 30 days with one Google Place Details call before the list answers. PR 2 (buttons and tab) ships before it.
- **Q2: C.** Photos on the saved list as on results; switch to no photos if Cost Management shows the free allowance used up.
- **Q3: the table-level grant.** `GRANT DELETE ON OBJECT::rr.bookmarks` for the backend identity, in `004_bookmarks.sql`, which the owner runs (gate A).

The questions as asked follow.

- **Q1 (policy and cost, owner via the specialist): stale saved places.** Google allows caching most place fields for 30 days; the place row of a saved place can be older, and the saved list shows it as stored (as a re-read of an old search already does). Options: A (recommended) PR 3 refreshes a saved place's row with one Place Details call when it is older than 30 days, before the list answers (cost above, tiny at this scale; needs a new client method and the Place Details field mask); B accept the stale card until the place shows up in a search again; C hide the Google fields of a stale card. PR 1 and PR 2 do not depend on the answer, but PR 2 should not be deployed with B unless the owner accepts it.
- **Q2 (new cost, owner via the specialist): photos on the saved list.** A: same as results (cost above), B: no photo on the saved tab (the card already draws a gradient placeholder), C: A now, B if Cost Management shows the free cap used up. Recommendation C.
- **Q3 (security, specialist):** `DELETE` on `rr.bookmarks` for the backend identity (decision 2) versus a soft delete. Recommendation: the table-level grant.
