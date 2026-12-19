# Hygiene ratings: retry failed lookups and match more names

- **Ticket:** RR-94 (investigation: RR-93)
- **Tier:** small; the coordinator reviews spec and plan
- **Status:** done (PR #122)
- **Date:** 2026-12-19
- **Plan:** `../plans/2026-12-19-hygiene-lookups.md`

## Problem

- A lookup that the Food Standards Agency (FSA) refuses or that fails on the network is stored as "not rated" for 30 days and never logged.
- A lookup that times out is tried again only after a new Google search, at least 24 hours later for the same query.
- 4 of 13 "not rated" places checked in RR-93 have an FSA rating that the name matching misses.
- Found while writing this spec: a first word such as "The" or "New" counts as a match on its own. "The Blue Door" takes the rating of "The Red Lion" at the same postcode when no better match exists.

## Failed lookups

- Any status other than 200, a network error, a timeout or an unreadable body is a failed lookup. It is logged as `hygiene lookup failed: FSA returned HTTP 403`, or with the error's class name, never with the place name or address.
- A failed lookup keeps what the place row already had. With no earlier check the card hides the badge; with a check older than 30 days it keeps the last known rating.
- The place is tried again after 5 minutes, by the next search that returns it or by Refresh on the saved place. A search reused from the last 24 hours also tries again; it still makes no Google call.
- After a 403 or 429 no lookup is sent for any place for 5 minutes. The lookups of one search start together (at most 10), so those already sent are not stopped. The FSA does not publish its limit; the one block seen in RR-93 lifted in under a minute.
- The delays live in the api process and are lost on a restart.

Opening the saved list makes no lookups: it stays fast, and Refresh covers a single place.

**Badge on Refresh.** A failed lookup no longer removes a badge that is on screen, because the row keeps its last known rating. The card therefore needs no flag like `photoUnavailable`, and the web app does not change.

## Matching

Order of the rules; the first that matches wins, and two different ratings under one rule still give none:

1. Equal names.
2. One name is the start of the other.
3. The FSA name starts with Google's name up to its first telling word.
4. Equal names once one of the two loses its lead word.

- Accents are ignored: "Ñañito's" matches "Nanito's".
- Lead words: the, new, la, le, les, el, los, las, il, lo. Rule 4 removes one from one side only and needs the rest to be equal: "Chatica" matches "La chatica", "Kumasi Market" matches "New kumasi market", but "The Market" does not match "New Market".
- A lead word, or a start shorter than three letters, is not telling alone; the next word is added. "The Blue Door" needs "The Blue …".

**"B Bagel Soho" and "B Bagel Bakery Bar": matched, by rule 3.** The FSA name must start with "B Bagel". That is stricter than the existing rule, which accepts one word ("Koya Soho" and "Koya-Ko"). The remaining risk is the one the app has today: another business at the same postcode with the same first telling words.

## Places already stored

Stored checks, right or wrong, hold for 30 days. Two ways to correct them:

| Option | Effect |
|---|---|
| Wait | No data change. Wrong entries last up to 30 days from their check, then until the next search or Refresh |
| **One-time recheck (recommended)** | One `UPDATE` clears the check time of places that are "not rated" or whose name begins with a lead word. Their badge is hidden until the next search or Refresh looks them up |

The recheck changes production data, so it runs only on the owner's yes, after the deploy.

## Not included

Finishing slow lookups in the background, the FSA data file, and log storage in production.

## Not verified here

- The new rules have run only against the names from RR-93 and made-up names, not against the FSA for every live place.
- How many live ratings come from the lead-word fault.
