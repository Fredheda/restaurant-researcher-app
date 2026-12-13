# Board: no demo cards on first open; clear search results

- **Ticket:** RR-86
- **Repo:** `restaurant-researcher-app`
- **Tier:** small (frontend only; coordinator review)
- **Status:** done (PR #106)
- **Date:** 2026-12-13
- **Plan:** `../plans/2026-12-13-board-first-view.md`

## Why

The owner, after using the saved list locally (RR-86): "When I first open the site it shows me two restaurants what are they? When I search for restaurants, there isn't really any way to get away from the search results again?" He agreed to both fixes below ("yes to both").

## What he sees

1. **First open.** No demo cards. The board shows his `Want to try` list. If he has saved nothing, it shows the `Results` tab with: "Search for a place above. Tap Save to keep it on Want to try."
2. **Leaving search results.** A `×` button in the header search field, and Esc in that field, clear the results and the typed text and return to the first view.

```
[ Search places…          × ] [Search]

  [Results]  [Want to try (2)]
```

## Decisions

1. **No results is not the same as empty results.** The page holds `results: PlaceResult[] | null`. `null` is the first view. An empty list after a search reads "No places found. Try another search."
2. **Which tab the first view shows.** `Want to try`, unless the list has loaded and is empty. While it loads, and after a failed load, the `Want to try` tab shows its loading line or its `Try again` button, so a paused database never reads as "nothing saved".
3. **The tab does not move under a tap.** Saving or removing pins the tab on screen: removing the last saved place on the first view shows "Nothing saved yet", not a jump to `Results`. A tab the user tapped stays until a search or a clear.
4. **Clear** drops results, selection, open overlay and compare panel, and focuses the search field. The `×` shows only when there is something to clear (typed text or results). It replaces the browser's own clear mark in the search field.
5. **A search cleared while still running stays cleared:** its answer (or error) is ignored.
6. **Places the chat adds** count as results, so `×` clears them too.

## Approaches considered

- **A (chosen): derive the first view** from "no results" and reuse the two tabs. Smallest change; no new screen.
- **B: a separate home screen** without tabs until a search runs. A second layout to keep up for one sentence of text.
- **C: start on `Results` and switch to the list once it loads.** The board would jump under the reader, often seconds after opening when the database has to wake.

## Out of scope

The chat, which still answers from fixtures (its own tickets). The backend and the API.

## Tests

Unit (Vitest): the first view with nothing saved and with a saved list; `×` and Esc; clearing a running search; the no-results text; the tab staying after the last removal. Browser (Playwright): search, clear by button, clear by Esc; reload with a saved place opens on the list. Existing browser tests that leaned on the demo cards add their cards through the search or the chat.

## Live check

Open the site: no demo cards. Search, then press `×`: the saved list (or the prompt) is back. Search again, press Esc: the same.
