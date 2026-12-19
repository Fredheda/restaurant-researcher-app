# Refresh keeps the photo when its lookup fails

- **Ticket:** RR-92
- **Tier:** small; the coordinator reviews spec and plan
- **Status:** done (PR #119)
- **Date:** 2026-12-19
- **Plan:** `../plans/2026-12-19-photo-kept-on-refresh.md`

## Problem

Refresh on a saved place removes the photo on screen when Google refuses the photo request. Google allows this project 50 photo requests a day, and a new search uses up to 10. The limit stays (owner, 2026-12-19).

- `photo_url` answers `None` both for "no photo" and for a refusal, and logs nothing about the refusal.
- The service remembers that `None` for an hour.
- The page clears the photo before it merges the refreshed card.

## Behaviour

- A card whose photo lookup failed carries `"photoUnavailable": true` and no `photo`. A card without a photo carries neither.
- Refresh with `photoUnavailable` keeps the photo and its credit. Everything else on the card is updated.
- Refresh of a place that has no photo still clears them.
- A failed lookup is logged as `photo lookup failed: photo returned HTTP 429`, or with the error's class name. The key, the URL and Google's answer are never logged.
- A failed lookup is remembered for 5 minutes, a successful one for an hour as before.

"Failed" means any status other than 200, a network error, a timeout or an unreadable body. A 200 answer without a usable https link counts as "no photo".

## Approaches

| Approach | Trade-off |
|---|---|
| **A flag on the card (chosen)** | One optional field in the contract; other readers of the card can ignore it |
| The page never clears a photo on refresh | No api change, but a photo Google has removed stays until a reload |
| The api sends the last known link again | The links are short-lived, so it could send a dead one |

## Not included

- A page load while the quota is used up shows cards without photos: there is no earlier photo on screen to keep.
- The hygiene badge has the same weakness on refresh: a failed lookup hides it. RR-93 covers hygiene lookups.

## Not verified here

Whether Google counts refused requests against the quota. With the 5-minute delay, one photo causes at most 12 refused requests an hour, and only while someone views it.
