# TfL journeys: minutes on the card, the route in the opened place

- **Ticket:** RR-26
- **Repo:** `restaurant-researcher-app`
- **Tier:** non-trivial (new outside service, secret, schema, API and UI)
- **Status:** accepted with the recommendations at the end; in progress
- **Date:** 2026-12-25
- **Plan:** `../plans/2026-12-25-tfl-journeys.md`

## TL;DR

- Each search result shows how long it takes from Canary Wharf by TfL. The opened place shows the route as a strip in TfL's line colours.
- The person can start somewhere else, for this visit to the page or as their new default.
- Journeys come from the deployed tfl-mcp server. When TfL gives no answer, the card says so and everything else works as before.
- Five small PRs: api, secrets and infra, cards and route, changing the start, chat.
- New: two environment variables, one key (already in the owner's password manager), one table, one Python dependency.
- Three departures from the ticket, each a question below: journeys are not sent over the search's event stream, tool descriptions are not fetched at startup, and the chat changes the start through the page.

## What exists already

The ticket dates from 2026-11-01. Checked on `main` at `6cf9c7a` and on tfl-mcp at `9ba7b9a`:

| Ticket item | State |
|---|---|
| Route drawing | Exists: `route-map.tsx`, `route-layout.ts`. Drawn only for the chat's demo places. Long journeys break it: with 7 and 9 legs, labels overlap |
| Card footer | Exists: `routeSummary` prints first line, stop and minutes when a card has a `journey`; compare has a Journey row |
| `Journey` type | Exists in `types.ts`; no api fills it |
| "from Canary Wharf" in the top bar | Exists as fixed text |
| Search event stream | The route exists but sends only keep-alive comments, and the page does not open it. The page also drops the search's id |
| Settings storage | None: no table, store or route |
| Chat | Still the demo. The real one is RR-66, then RR-44 |
| tfl-mcp key | In the owner's password manager (RR-24); no app reads it |
| Coordinates of places | Stored in `rr.places` |

What tfl-mcp returns, read from its code:

- `plan_journey` takes a station's journey id or `lat,lon` at both ends, so a place needs no station lookup.
- It returns up to 3 options, each with minutes and legs (mode, line name, from, to, minutes). **No colours**, so this app keeps the colour table.
- Every failure (TfL down, too many requests, no route) comes back as one short text. This app cannot tell them apart.
- It waits up to 10 seconds for TfL, calls TfL without an app key, and starts cold after idle.

## What people see

```
Koya Soho                          Koya Soho                 Koya Soho
Google 4.5 ★   ££                  Google 4.5 ★   ££         Google 4.5 ★   ££
Finding route…                     Elizabeth line →          No route right now
                                   Tottenham Court Road
                                   · 24 min
```

- **Search results.** Cards appear as fast as today. Each then says `Finding route…` until its own minutes arrive, first line and stop as in the drawing.
- **Opened place, from any tab.** The route strip with `Route from Canary Wharf` and the total. A place without a journey, or with one older than 10 minutes, asks again when it is opened.
- **Want to try and Been.** Cards show minutes when the page already knows them; they do not ask for all places at once (question 2).
- **Route strip.** Line colours from TfL's digital colour standard; walking dashed; Overground lines with a white core, because Weaver and Metropolitan, and Windrush and Central, have the same colour. Every line is also named, so colour is never the only sign. More than 5 legs make the strip wider; it scrolls sideways inside its box on a phone.
- **Top bar.** `from Canary Wharf` becomes a button. It opens a small window: type a station, pick one of up to 5 matches, then `Use for now` or `Make it my default`. Minutes and routes are asked again at once.
- **Credit.** TfL's [terms](https://tfl.gov.uk/corporate/terms-and-conditions/transport-data-service) ask for "Powered by TfL Open Data" and two copyright lines. The first stands under the results; all three stand under the route strip.

## Rules

1. The journey leaves now, by the quickest option TfL offers. The total includes waiting, so it can be more than the sum of the legs.
2. `Use for now` lasts until the page is reloaded. The default is stored per person.
3. An answer for an earlier start is dropped, never shown under the new one.
4. The start is a station, not an address. It goes to TfL as a station id, without anything about the person.
5. The chat's demo places keep their built-in journeys.

## When TfL fails

| Case | Card | Opened place |
|---|---|---|
| Waiting | `Finding route…` | `Finding route…` |
| tfl-mcp or TfL fails, is too slow, or finds no route | `No route right now` | `No route right now.` and `Try again` |
| Place without coordinates | `No route right now` | the same |
| `TFL_MCP_URL` not set (before the infra deploy, local runs) | `No route right now` | the same |
| The saved default cannot be loaded | Canary Wharf is used | the same |
| Station search fails or finds nothing | | `No station found. Check the spelling or try again.` |

A failure is logged with the tool's name and the error class or HTTP status only, never the place, start, server or key.

## Limits and caching

| What | Value | Why |
|---|---|---|
| One call to tfl-mcp | 20 s | a cold start plus tfl-mcp's own 10 s wait |
| One journey, with the wait for a slot | 40 s | the web proxy gives up after 60 s |
| Calls at once | 4, in the page and in the api | leaves the browser room for saves |
| Answer kept | 10 min per start and place, in the api's memory, shared by all users | departures and disruptions change; nothing in it is personal |
| Failure kept | not at all | the next try may work |

No journey is stored in the database. After a restart the first search asks again.

## API

Same conventions as `/api/bookmarks`: `401` without a signed-in person, `422` for a bad body.

| Route | What it does | PR |
|---|---|---|
| `POST /api/journeys` | `{placeId, startId?}` returns `{journey}`. `404` for an unknown place or one without coordinates, `503` for no journey | 1 |
| `POST /api/stations` | `{query}` returns `{stations: [{id, name}]}`, at most 5; `503` when tfl-mcp cannot be reached | 4 |
| `GET /api/settings` | `{start: {id, name}}`, Canary Wharf when nothing is stored; `503` while the database wakes | 4 |
| `POST /api/settings` | `{start: {id, name}}` stores the default | 4 |

They are POSTs with a body so that no place or start stands in an address that a server logs.

## Storage

`backend/sql/007_settings.sql`, idempotent, applied by the owner.

| Table | Columns |
|---|---|
| `rr.settings` | `user_id` (primary key), `start_id`, `start_name`, `updated_at` |

The schema-wide rights of the backend identity cover it: no `DELETE` and no new grant. As with `rr.bookmarks`, there is no foreign key to `rr.users`.

## Secrets and variables

| Name | Where | Meaning |
|---|---|---|
| `TFL_MCP_URL` | api and agent app; environment secret of `production` | origin of the tfl-mcp server. Kept as a secret so that public run logs mask it |
| `TFL_MCP_KEY` | api and agent app; environment secret of `production` | its `mcp_extension` system key, sent as `x-functions-key` |

Both are optional for the app, so code can be deployed before infra. `infra/deploy.sh` requires both. The key has no expiry date; if tfl-mcp gets a new one, journeys fail until the secret is replaced and **Deploy infra** has run.

## Approaches

| Approach | Trade-off |
|---|---|
| **A (recommended): the page asks for each journey** | Same way for results, opened places and a new start; one failure stays on one card; api and web can scale to zero as soon as the answers are in |
| B (the ticket): `journey` events on the search's stream | Covers only fresh searches: opened saved places and a changed start need a second way. An open stream keeps both apps running, up to 30 minutes at a time, and is cut after 240 seconds by the ingress |
| C: journeys inside the search answer | Simplest, but the slowest journey delays every card |

RR-27 (research that takes minutes) can still use the stream.

| How to call tfl-mcp | Trade-off |
|---|---|
| **The `mcp` library 1.30.0 (recommended)** | Official client, 11 packages with it; `mcp` 2 brings a second HTTP library, and tfl-mcp itself stays below 2 |
| `langchain-mcp-adapters`, as in tfl-mcp's own agent | Turns tools into model tools, which this app does not need: it calls two tools with fixed arguments |

## Cost

- **Azure Functions.** Microsoft gives 250,000 runs and 100,000 GB-seconds a month free per subscription ([pricing](https://azure.microsoft.com/en-us/pricing/details/functions/)). tfl-mcp runs with 2 GB, so a journey of 3 seconds uses 6 GB-seconds: about 16,000 journeys, or 1,600 searches of 10 places, a month. The 3 seconds are an assumption; the owner's first check measures it. The free amount is shared with everything else in the subscription.
- **TfL:** free. **Google:** no new call. **SQL:** one small row per person. **OpenAI:** nothing until PR 5.

## Not included

Addresses as a start, location from the browser, driving or cycling, departure boards, leaving later, step-free routes, disruption texts, journeys between two places.

## Questions for the owner

Merging this PR accepts the recommendations; otherwise answer by number.

1. **How do journeys reach the page?** A: the page asks for each place. B: over the search's event stream, as the ticket says. **Recommendation: A**, for the reasons under "Approaches".
2. **Minutes on Want to try and Been?** A: only where the page already knows them, and when a place is opened. B: ask for every card when the tab opens; 30 saved places are 30 calls at each opening. **Recommendation: A**; B is a small change later.
3. **What can be a start?** A: stations. B: also addresses and postcodes, which needs a paid Google call or a change in tfl-mcp, and would send a home address to one of them. **Recommendation: A.**
4. **A TfL app key for tfl-mcp?** It calls TfL without one. TfL's terms name 500 calls a minute and speak of registering; I found no published limit for calls without a key. A search makes up to 10. **Recommendation:** go ahead without it, and open a ticket in the tfl-mcp project to add a free key before using the app heavily.
5. **Google's terms.** Google data from the Places API must not be used "in conjunction with a non-Google map" ([terms](https://cloud.google.com/maps-platform/terms/maps-service-terms), section 15.2). The strip has no geography, so I read it as a diagram, not a map. This is a reading, not legal advice. **Recommendation:** go ahead, and never put the route on a real map that is not Google's.
6. **Fetching tool descriptions at startup,** as the ticket asks? This repo's rule is that startup calls no remote service, and the two tools are called with fixed arguments. **Recommendation: no.**
7. **How does the chat change the start?** A: through the page, which holds the start for this visit. B: a tool in the agent app that writes the default, as the ticket says; the page would not notice. **Recommendation: A.**

## Not verified here

- No call was made to tfl-mcp or TfL. That Canary Wharf's station id (`940GZZLUCYF`) gives good routes, how long a journey takes and what the cold start costs are the owner's first check.
- The names TfL gives the Overground lines, buses and trains. An unknown name gets a neutral grey, never a wrong colour.
- The colours are from TfL's [digital colour standard](https://blog.tfl.gov.uk/2022/12/22/digital-colour-standard/), read through a text copy of the page. The PR that shows them compares them with the page.
