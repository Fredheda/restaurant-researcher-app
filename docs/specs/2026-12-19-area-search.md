# Area searches return venues in the area

- **Ticket:** RR-91
- **Tier:** small; the coordinator reviews spec and plan
- **Status:** done (PR #116)
- **Date:** 2026-12-19
- **Plan:** `../plans/2026-12-19-area-search.md`

## Problem

Owner, 2026-12-19: searching a place or area shows a result named after the area, not places in it.

The typed text goes to Places Text Search unchanged. A bare area ("Soho", "Shoreditch", "Canary Wharf") returns the area itself, and it is shown as a venue card. Its types include `political`.

## Behaviour

- The query is sent as typed.
- If there is at least one result and every result is an area, one more search is made for `restaurants and bars in <query>`, and its results are shown.
- Any other answer (venues, a mix, nothing) is kept as it is.
- A stored search whose places are all areas is not reused.
- The search keeps the typed text as its query.

Cost: one extra Text Search call for an area search only.

## Approaches

| Approach | Trade-off |
|---|---|
| **Search again when only areas come back (owner's choice, 736 A)** | A second call for area searches |
| Always add "restaurants and bars in" | A name search is padded with unrelated places, and ranking by rating can bury the named one |
| `includedType=restaurant` | Takes one type, so bars drop out |
