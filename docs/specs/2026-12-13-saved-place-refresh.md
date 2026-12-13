# Refresh a saved place by button

- **Ticket:** RR-79 (PR 3 of [bookmarks](2026-12-08-bookmarks.md); replaces its automatic 30-day refresh, Q1 A)
- **Repo:** `restaurant-researcher-app`
- **Tier:** non-trivial (paid API call, new endpoint); the specialist approves spec and plan
- **Status:** done (PR #109)
- **Date:** 2026-12-13
- **Plan:** `../plans/2026-12-13-saved-place-refresh.md`

## TL;DR

- A saved place gets an "Updated <date>" line and a **Refresh** button in its detail view.
- One press makes one Google Place Details call for that place and stores the answer. Nothing refreshes on its own.
- One PR, backend and frontend. No schema change, no new Azure resource.
- Owner actions: merge, local run, Deploy.
- Cost: free up to 1,000 refreshes a month, then $20 per 1,000.

## Decisions

Owner, 2026-12-13:

- "the bookmarks refresh - lets make it manual via button rather than automatically". No automatic refresh.
- "718 B": a saved place keeps showing its Google fields however old they are, with the "Updated <date>" line. Google's [Places policies](https://developers.google.com/maps/documentation/places/web-service/policies) allow storing the place ID indefinitely and coordinates for 30 days, and state no storage exception for other fields, user-saved places or private use. The owner accepts that risk.

## Design

1. **Where:** the detail view of a saved place, opened from either tab. Unsaved places show neither the line nor the button. Owner, 2026-12-13: "on each", one button per saved place and no "Refresh all".
2. **Date:** each card carries `updatedAt`, the time its Google fields were fetched. The view shows `Updated 13 Dec 2026` (London time). A search that returns the place also renews it.
3. **Button:** `Refresh`; `Refreshing…` and disabled while the call runs. On success the open view, the saved list and a matching result card show the new data. On failure an alert says `Could not refresh <name>. Try again.` and the view keeps the old data. If Google fails, the stored row is unchanged. If only the save passes its 20 s limit, the write may still land and the Google call is spent.
4. **API:** `POST /api/bookmarks/refresh` with `{placeId}` answers `200 {place: card}`. `404 {error: "not saved"}` if the signed-in user has not saved that place, so only a saved place can cost a call. `503 {error: "refresh unavailable"}` if Google or the database fails. `401` and `422` as on the other routes. The web proxy already passes this path.
5. **Google call:** `GET https://places.googleapis.com/v1/places/{id}` with the key in `X-Goog-Api-Key` and the search's field mask without the `places.` prefix. Same fields as search, so a refreshed card and a searched card are alike.
6. **Stored:** the shared `rr.places` row is updated with the answer and `fetched_at`. The hygiene rating follows the search rule: looked up again only when its own check is older than 30 days. The backend identity already has `UPDATE`.

## Cost

Source: [Google Maps Platform pricing](https://developers.google.com/maps/billing-and-pricing/pricing), no date on the page, read 2026-12-13.

The mask includes rating, rating count, price level and opening hours, so a call bills as **Place Details Enterprise**: 1,000 free a month, then $20 per 1,000. A new photo reference also costs one **Place Details Photos** call: 1,000 free a month (shared with search and the saved list), then $7 per 1,000.

| Refreshes a month | Details | Photos, at most | Total at most |
|---|---|---|---|
| 20 | $0 | $0 | $0 |
| 200 | $0 | $0 (if searches leave room) | $0 to $1.40 |
| 1,500 | $10 | $10.50 | $20.50 |

## Not included

- Automatic or bulk refresh.
- Showing that a place closed or moved (`businessStatus`, `movedPlaceId`). Google documents no error for an obsolete ID; such a call shows the failure alert.
- A limit on repeat presses: the button is disabled while a call runs, and only approved users reach the endpoint.
- Updating searches the api process still holds in memory: reading such a search back by id shows the old card until it drops out of that list.

## Tests

- Backend, offline: the details request (URL, key header, mask without prefix) and its error cases; the route (refreshed card and stored row, 404 for another user's or an unsaved place, no Google call then, 503 keeps the old row, 401, 422).
- Frontend: the request function; line and button only on a saved place; pending state; success updates view and list; failure keeps data and alerts.
- Browser test: open a saved place, press Refresh, see the new date.

## Acceptance

After the Deploy: open a saved place, press `Refresh`, the date becomes today.
