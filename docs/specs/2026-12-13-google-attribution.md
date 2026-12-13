# Google Maps attribution and photo credits

- **Ticket:** RR-88
- **Tier:** small; the coordinator reviews spec and plan
- **Status:** done (PR #111)
- **Date:** 2026-12-13
- **Plan:** `../plans/2026-12-13-google-attribution.md`

## Intent

The app shows Google Places data without a map. Google then requires the words "Google Maps" (or its logo) with the data, and the author's credit with each photo ([policies](https://developers.google.com/maps/documentation/places/web-service/policies), [photos](https://developers.google.com/maps/documentation/places/web-service/place-photos), read 2026-12-13).

## Decisions (owner, 2026-12-13)

- One PR: the text and the photo credit together, with a schema change.
- The plain text "Google Maps", not the logo.

## Behaviour

| Where | What shows |
|---|---|
| Card | Bottom line "Photo: {author} · Google Maps"; "Google Maps" alone when there is no author or no photo |
| Detail view | "Google Maps" in the Overview section |
| Compare | "Google Maps" under the table when any compared place is from Google |
| Rating sheet | "Google Maps" under the place name (added in review) |
| Fixture places (chat demo) | Nothing |

- The author's name links to their Google Maps profile. On a card with a photo, "Google Maps" links to that photo on Google Maps.
- "Google Maps" is never translated or wrapped, 12 px, grey `#5E5E5E`, regular weight.
- A photo whose author is unknown (cached before this change) is not shown. Refresh, or a search that asks Google again, brings it back with its credit.

## Data

- Google already returns the author and the link inside the `photos` field the app asks for: no new call, no new price tier.
- Three nullable columns on `rr.places`: `photo_author`, `photo_author_url`, `photo_maps_url`. `NULL` author means unknown; `''` means Google named none.
- Only `https` links are stored.
- The owner applies the schema before the deploy. The new api cannot read places without the columns.

## Out of scope

- The Google Maps logo, author avatars, a second author on one photo.
- Review attribution: the app shows no Google reviews.

## Approaches

| Approach | Trade-off |
|---|---|
| **One PR with schema change (chosen)** | Complete at once; needs an owner schema run |
| Text now, credits later | Smaller first step; photos stay uncredited meanwhile |
| Remove photos | No schema, lower cost; cards lose their pictures |
