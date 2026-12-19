# Ratings, PR 2: the screens (plan)

- **Ticket:** RR-98
- **Repo:** `restaurant-researcher-app`
- **Tier:** non-trivial
- **Spec:** `docs/specs/2026-12-19-ratings.md`
- **Status:** approved by the specialist with changes (2026-12-19); the changes are in
- **Date:** 2026-12-19
- **Diagram:** `diagrams/2026-12-19-ratings-frontend.mmd`
- **Order:** after PR 1 (`2026-12-19-ratings-backend.md`) has merged. Branch from `main`. Run commands from the worktree root unless they say `cd frontend`.

## TL;DR

- Ships the browser side of ratings: stars, the rating form, the `You` line and rate button on cards, the **Been** tab, the visits in an opened place, and `Keep it there`.
- Removes the 1 to 10 `ScoreBar`, the demo drafts and `alreadyRated`.
- 25 files that count towards the PR size, plus 2 fixtures and 1 doc; about 2,190 added and 550 removed lines. That is the limit of 25: see "Size".
- No new dependency, no proxy change, no backend change.
- Owner actions: apply the schema to the development copy, try it in a local run, merge, then the live steps in the spec.
- Cost: no new resource. Opening Been makes Google photo calls: see below.

## Cost estimate

The page calls `GET /api/visits` when it opens (no Google call). It calls `GET /api/visits/places` when Been is opened and a card is missing, and after a success not again until the page is reloaded. That second call makes one photo call per card whose photo the api has not cached in the last hour.

| Been opened 30 times a month with | Photo calls | Cost if search has used up the free calls |
|---|---|---|
| 20 places | 600 | $4.20 |
| 50 places | 1,500 | $10.50 |

Place Details Photos: $7.00 per 1,000 above 1,000 free a month ([Google's price page](https://developers.google.com/maps/billing-and-pricing/pricing), read 2026-12-19; no date of its own seen). The project's limit of 50 photo requests a day stays, by owner decision. A card beyond it comes without a photo and shows the coloured placeholder the app already has; checked on the screenshots.

## Architecture diagram

`diagrams/2026-12-19-ratings-frontend.mmd`.

## Contract with PR 1

From "API contract for PR 2" in the backend plan:

| Contract | Here |
|---|---|
| Every visit key is sent, `null` where empty | `newVisit` sets them all; an empty note is sent as `null` |
| The answer holds the visit that was sent, cleaned | `useVisits` in `visits.ts` keeps the answer, never the draft |
| A late older attempt answers with its own body | `save` ignores an answer older than the one shown, and any answer after the visit was deleted or found gone |
| `404 not found` on an edit | `VisitGone`: "This visit was deleted.", and the visit leaves the lists |
| `404 unknown place` | `UnknownPlace`: "This place is not stored yet. Try again in a moment." The form keeps everything; `Save again` sends the same id |
| Repeat a save on `502` and `503` | `post` in `visits.ts` turns both into `Unavailable`; `untilAwake` repeats with the same id and `isNew` |

## Decisions

1. **State.** Visits live in the hook `useVisits` in `visits.ts`. `page.tsx` keeps only what is open and the Want to try list.
2. **Been is derived, not stored.** Its order and count come from the visits; a card is looked up by id. So a new visit, an edited date and a deleted last visit need no second request. A place rated on this page brings its own card.
3. **The waking loop** of the saved list becomes `untilAwake` and serves all lists, saves and deletes.
4. **Late lists.** A visit saved before the visits arrived is merged into them. A rated place is taken out of a saved list that arrives later, with the existing early-tap mechanism.
5. **One modal** for the opened place, the form and the two questions: the last opened one gets Esc and Tab, and the focus returns to where it was, or to the selected tab when that card has left the list. The native `<dialog>` is not used: the repo's jsdom has no `showModal`, and a browser may close it on a second Esc without asking the page, which would lose typed text.
6. **The message** `... moved from Want to try to Been.` stays until it is used, dismissed or replaced. It is drawn inside the opened place's modal, or the keyboard could not reach `Keep it there`. The mockup's 9 seconds are too short for some people.
7. **Empty stars** are outlined (`☆`) in the muted colour: 4.4:1 on white, against 1.7:1 in the mockup. Green stars are 8.1:1. Shape and colour both tell them apart.
8. **Star buttons** are 36 by 44 px, so a label and five stars fit one row at 360 px.
9. **In the visit history** an aspect without stars is left out; a dish without stars says `no stars`.
10. **Closing while saving** asks "Still saving. Close anyway? Your visit may still be stored." Closing ends the repeats, not the request under way. If that one is stored, the visit appears. A form opened since then, also for the same visit, stays open with its text.
11. **Two visits on one day** are named `14 Dec 2026, 1 of 2` and `2 of 2`, newest first: in the list, on their buttons and in the delete question. The question shows that name above the spec's text.

## Size

25 of at most 25 files. Not counted: `docs/` and the fixtures `places.ts` and `visit-drafts.ts`. Counted: the test `fixtures/places.test.ts`. There is no room for one more file, so the hook `useVisits` lives in `visits.ts`.

## What was proven, and what was not

Run on 2026-12-19 in a scratch worktree of `main` (aad4634) with the backend plan applied first, Node 26.15.1, npm 12.2.2, `npm ci`:

- The backend plan on `main`: 328 tests pass, also after this plan is applied; `ruff` and `pyright` are clean.
- The blocks of this plan, taken from this file and applied in order on top of that: red as stated in Task 1, then 293 unit tests, lint, `tsc`, build and 17 browser tests pass.
- 56 deliberate bugs, one at a time: each makes at least one test fail. Most rows of "What each test catches" come from them.
- Screens looked at in Chromium at 1280 and 360 px: Been, the opened place, two visits on one day, the form, the delete question, the question while saving, the message.
- The owner's lock check (below): `PASS` against PR 1's api with in-memory stores and one stored visit; `STOP` with its reason against a freshly started api without a database, an api that is down and one that answers with HTML; `FAIL` when saves answer with plain text. That proves the script, not the lock.

Not proven:

- Nothing ran against a real database. The browser tests use the fake api, which follows the contract: only the owner's local run joins the screens, PR 1's api and the database.
- No real screen reader, phone or Safari. Roles, names, focus and keys are tested in jsdom, the main flow in Chromium.
- `scripts/ci-local.sh` was not run as a whole.

## Task 1: tests first

Every code block is the file as it was proven. `new file` and `replace the whole file` blocks are complete; `diff` blocks apply with `git apply` from the worktree root.

- [ ] **Step 1: build the app as it is, for the red browser run**

Do this before adding a test: `next build` type-checks the tests too, so the old app no longer builds beside the new ones.

```bash
cd frontend && npm ci && npm run build
```

Expected: the build ends with the list of routes and exit code 0.

- [ ] **Step 2: `frontend/app/visits.test.tsx` (new file)**

````tsx file=frontend/app/visits.test.tsx
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import Page from "./page";
import { PLACES } from "./fixtures/places";
import type { PlaceResult } from "./types";
import { localDay, upsertVisit, type Visit } from "./visits";

const google = (id: string, name: string): PlaceResult => ({
  ...PLACES[2],
  id,
  name,
  source: "google",
  updatedAt: "2026-01-05T12:00:00+00:00",
});
const koya = google("koya", "Koya");
const kiln = google("kiln", "Kiln");
const swift = google("swift", "Swift");

const visit = (id: string, placeId: string, visitedOn: string, more: Partial<Visit> = {}): Visit => ({
  id,
  placeId,
  visitedOn,
  restaurant: null,
  vibe: null,
  staff: null,
  service: null,
  note: null,
  items: [],
  ...more,
});

type Answer = Response | Promise<Response>;

/** An api that stores visits; `override` answers first when it returns something. */
function stubApi({
  saved = [],
  visits = [],
  rated = [],
  results = [],
  override = () => undefined,
}: {
  saved?: PlaceResult[];
  visits?: Visit[];
  rated?: PlaceResult[];
  results?: PlaceResult[];
  override?: (call: string, body: { isNew?: boolean; visit: Visit }) => Answer | undefined;
} = {}) {
  const calls: { call: string; body: never }[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const call = `${init?.method ?? "GET"} ${String(input).replace("/api/", "")}`;
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ call, body: body as never });
    const answer = override(call, body);
    if (answer) return answer;
    switch (call) {
      case "GET bookmarks":
        return Response.json({ places: saved });
      case "GET visits":
        return Response.json({ visits });
      case "GET visits/places":
        return Response.json({ places: rated });
      case "POST visits":
        return Response.json({ visit: body.visit });
      case "POST visits/delete":
        return Response.json({ id: body.id });
      case "POST searches":
        return Response.json({ id: "s1", query: "q", places: results });
      default:
        return Response.json({});
    }
  });
  return {
    count: (call: string) => calls.filter((c) => c.call === call).length,
    bodies: <T = { isNew: boolean; visit: Visit }>(call: string) =>
      calls.filter((c) => c.call === call).map((c) => c.body as T),
  };
}

function later() {
  let answer: (response: Response) => void = () => undefined;
  const response = new Promise<Response>((resolve) => (answer = resolve));
  return { response, answer: (body: object) => act(async () => answer(Response.json(body))) };
}

const tab = (name: string | RegExp) => screen.getByRole("tab", { name });
const cardIds = () =>
  screen.queryAllByTestId(/^card-/).map((el) => el.getAttribute("data-testid")!.slice(5));
const card = (id: string) => within(screen.getByTestId(`card-${id}`));
const openCard = (id: string) => userEvent.click(card(id).getAllByRole("button")[0]);
const overlay = () => within(screen.getByTestId("detail-overlay"));
const press = (name: string | RegExp) => userEvent.click(screen.getByRole("button", { name }));

afterEach(() => vi.unstubAllGlobals());

describe("days", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("uses the person's own day, on both sides of UTC", async () => {
    vi.stubEnv("TZ", "Pacific/Kiritimati");
    expect(localDay(new Date("2026-12-18T23:30:00Z"))).toBe("2026-12-19");
    vi.stubEnv("TZ", "America/Los_Angeles");
    expect(localDay(new Date("2026-01-01T03:00:00Z"))).toBe("2025-12-31");
    vi.resetModules();
    const fresh = await import("./visits");
    expect(fresh.dayLabel("2026-12-14")).toBe("14 Dec 2026");
  });
});

describe("upsertVisit", () => {
  const list = [visit("a", "p", "2026-12-14"), visit("b", "p", "2026-12-14"), visit("c", "p", "2026-11-02")];
  const ids = (changed: Visit) => upsertVisit(list, changed).map((v) => v.id);

  it("keeps the newest first, also for two visits on one day", () => {
    expect(ids(visit("new", "p", "2026-12-14"))).toEqual(["new", "a", "b", "c"]);
    expect(ids(visit("new", "p", "2026-10-01"))).toEqual(["a", "b", "c", "new"]);
    expect(ids(visit("b", "p", "2026-12-14", { vibe: 5 }))).toEqual(["a", "b", "c"]);
    expect(ids(visit("a", "p", "2026-11-20"))).toEqual(["b", "a", "c"]);
  });
});

describe("Been tab and the stars on the cards", () => {
  it("counts places, shows the latest stars given, and loads the cards only when opened", async () => {
    const api = stubApi({
      saved: [koya, swift],
      visits: [
        visit("v3", "koya", "2026-12-14"),
        visit("v2", "kiln", "2026-12-05"),
        visit("v1", "koya", "2026-11-02", { restaurant: 4 }),
      ],
      rated: [kiln, koya],
    });
    render(<Page />);
    await screen.findByRole("tab", { name: "Been (2)" });
    expect(card("koya").getByTestId("you-line")).toHaveTextContent("You★★★★☆2 visits, last 14 Dec 2026");
    expect(card("koya").getByRole("button", { name: "Rate another visit to Koya" })).toBeInTheDocument();
    expect(card("swift").queryByTestId("you-line")).toBeNull();
    expect(card("swift").getByRole("button", { name: "Rate a visit to Swift" })).toBeInTheDocument();
    expect(api.count("GET visits/places")).toBe(0);

    await userEvent.click(tab("Been (2)"));
    await screen.findByTestId("card-kiln");
    expect(cardIds()).toEqual(["koya", "kiln"]);
    expect(card("kiln").getByTestId("you-line")).toHaveTextContent("Youno stars yet1 visit, last 5 Dec 2026");
    await userEvent.click(tab("Results"));
    await userEvent.click(tab("Been (2)"));
    expect(api.count("GET visits/places")).toBe(1);
  });

  it("says when there are no visits, without asking for cards", async () => {
    const api = stubApi();
    render(<Page />);
    await userEvent.click(await screen.findByRole("tab", { name: "Been (0)" }));
    expect(screen.getByText("No visits yet. Rate a place after you have been there.")).toBeInTheDocument();
    expect(api.count("GET visits/places")).toBe(0);
  });

  it("shows no count and no You line when the visits did not load, and loads them on retry", async () => {
    let broken = true;
    stubApi({
      saved: [koya],
      visits: [visit("v1", "koya", "2026-12-14")],
      rated: [koya],
      override: (call) =>
        call === "GET visits" && broken ? Response.json({}, { status: 500 }) : undefined,
    });
    render(<Page />);
    await screen.findByTestId("card-koya");
    expect(card("koya").queryByTestId("you-line")).toBeNull();
    await userEvent.click(tab("Been"));
    expect(await screen.findByText("Could not load your visits.")).toBeInTheDocument();
    broken = false;
    await press("Try again");
    expect(await screen.findByRole("tab", { name: "Been (1)" })).toBeInTheDocument();
    expect(await screen.findByTestId("card-koya")).toBeInTheDocument();
  });

  it("loads only the cards again when only they failed", async () => {
    let broken = true;
    const api = stubApi({
      visits: [visit("v1", "koya", "2026-12-14")],
      rated: [koya],
      override: (call) =>
        call === "GET visits/places" && broken ? Response.json({}, { status: 500 }) : undefined,
    });
    render(<Page />);
    await userEvent.click(await screen.findByRole("tab", { name: "Been (1)" }));
    await screen.findByText("Could not load your visits.");
    broken = false;
    await press("Try again");
    expect(await screen.findByTestId("card-koya")).toBeInTheDocument();
    expect(api.count("GET visits")).toBe(1);
  });

  it("reorders after an edit, keeps the place open after its last visit is deleted", async () => {
    stubApi({
      visits: [visit("v2", "koya", "2026-12-14"), visit("v1", "kiln", "2026-12-05")],
      rated: [koya, kiln],
    });
    render(<Page />);
    await userEvent.click(await screen.findByRole("tab", { name: "Been (2)" }));
    await screen.findByTestId("card-koya");
    await openCard("koya");
    await press("Edit visit on 14 Dec 2026");
    fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2026-11-01" } });
    await press("Save visit");
    expect(await overlay().findByText("1 Nov 2026")).toBeInTheDocument();
    expect(cardIds()).toEqual(["kiln", "koya"]);

    await press("Delete visit on 1 Nov 2026");
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
    await press("Delete");
    expect(await overlay().findByText("No visits yet.")).toBeInTheDocument();
    expect(screen.getByTestId("detail-overlay")).toHaveFocus();
    expect(cardIds()).toEqual(["kiln"]);
    expect(tab("Been (1)")).toBeInTheDocument();
  });

  it("refreshes a place that is rated but no longer saved", async () => {
    stubApi({
      visits: [visit("v1", "koya", "2026-12-14")],
      rated: [koya],
      override: (call) =>
        call === "POST bookmarks/refresh"
          ? Response.json({ place: { ...koya, name: "Koya Soho", updatedAt: "2026-12-13T12:00:00+00:00" } })
          : undefined,
    });
    render(<Page />);
    await userEvent.click(await screen.findByRole("tab", { name: "Been (1)" }));
    await screen.findByTestId("card-koya");
    await openCard("koya");
    await press("Refresh");
    expect(await overlay().findByText("Updated 13 Dec 2026")).toBeInTheDocument();
    expect(card("koya").getByText("Koya Soho")).toBeInTheDocument();
  });
});

describe("saving a visit", () => {
  it("moves the place from Want to try to Been and can keep it on both", async () => {
    const api = stubApi({ saved: [koya] });
    render(<Page />);
    await screen.findByRole("tab", { name: "Been (0)" });
    await press("Rate a visit to Koya");
    await press("Save visit");
    expect(await screen.findByText("Koya moved from Want to try to Been.")).toBeInTheDocument();
    expect(tab("Want to try (0)")).toHaveAttribute("aria-selected", "true");
    expect(tab("Want to try (0)")).toHaveFocus();
    expect(tab("Been (1)")).toBeInTheDocument();
    const [sent] = api.bodies("POST visits");
    expect(sent.isNew).toBe(true);
    expect(sent.visit).toMatchObject({ placeId: "koya", visitedOn: localDay() });

    await press("Keep it there");
    expect(api.bodies<object>("POST bookmarks")).toEqual([{ placeId: "koya", saved: true }]);
    expect(tab("Want to try (1)")).toBeInTheDocument();
    expect(screen.queryByText(/moved from/)).toBeNull();
    await userEvent.click(tab("Been (1)"));
    expect(cardIds()).toEqual(["koya"]);
  });

  it("puts a place rated again first on Been, and says nothing when it was not on the list", async () => {
    stubApi({
      visits: [visit("v2", "koya", "2026-12-14"), visit("v1", "kiln", "2026-12-05")],
      rated: [koya, kiln],
    });
    render(<Page />);
    await userEvent.click(await screen.findByRole("tab", { name: "Been (2)" }));
    await press("Rate another visit to Kiln");
    await press("Save visit");
    expect(await screen.findByText(/^2 visits/)).toBeInTheDocument();
    expect(cardIds()).toEqual(["kiln", "koya"]);
    expect(screen.queryByText(/moved from/)).toBeNull();
  });

  it("is not undone by lists that were asked for before the save and arrive after it", async () => {
    const oldSaved = later();
    const oldVisits = later();
    stubApi({
      results: [koya],
      rated: [kiln],
      override: (call) =>
        ({ "GET bookmarks": oldSaved.response, "GET visits": oldVisits.response })[call],
    });
    render(<Page />);
    await userEvent.type(screen.getByLabelText("Search places"), "udon{Enter}");
    await userEvent.click(await screen.findByRole("button", { name: "Rate a visit to Koya" }));
    await press("Save visit");
    expect(screen.queryByRole("dialog")).toBeNull();
    await oldSaved.answer({ places: [koya, swift] });
    await oldVisits.answer({ visits: [visit("v1", "kiln", "2026-12-05")] });
    expect(tab("Want to try (1)")).toBeInTheDocument();
    expect(screen.queryByText(/moved from/)).toBeNull();
    await userEvent.click(tab("Been (2)"));
    await screen.findByTestId("card-kiln");
    expect(cardIds()).toEqual(["koya", "kiln"]);
  });

  it("shows the visit as stored, with the message inside the open place", async () => {
    stubApi({
      saved: [koya],
      override: (call, body) =>
        call === "POST visits"
          ? Response.json({ visit: { ...body.visit, note: "As stored" } })
          : undefined,
    });
    render(<Page />);
    await screen.findByTestId("card-koya");
    await openCard("koya");
    await press("Rate a visit");
    await userEvent.type(screen.getByLabelText(/^Note/), "typed");
    await press("Save visit");
    expect(await overlay().findByText("As stored")).toBeInTheDocument();
    const modal = screen.getByTestId("detail-overlay").parentElement;
    expect(modal).toContainElement(screen.getByRole("button", { name: "Keep it there" }));
  });

  it("edits without touching Want to try, and says when the visit is gone", async () => {
    let gone = false;
    const api = stubApi({
      saved: [koya],
      visits: [visit("v1", "koya", "2026-12-14", { note: "Queue" })],
      override: (call) =>
        call === "POST visits" && gone
          ? Response.json({ error: "not found" }, { status: 404 })
          : undefined,
    });
    render(<Page />);
    await screen.findByRole("tab", { name: "Been (1)" });
    await openCard("koya");
    await press("Edit visit on 14 Dec 2026");
    await userEvent.type(screen.getByLabelText(/^Note/), " early");
    await press("Save visit");
    expect(await overlay().findByText("Queue early")).toBeInTheDocument();
    expect(api.bodies("POST visits")[0]).toMatchObject({ isNew: false, visit: { id: "v1" } });
    expect(tab("Want to try (1)")).toBeInTheDocument();

    gone = true;
    await press("Edit visit on 14 Dec 2026");
    await press("Save visit");
    expect(await screen.findByRole("alert")).toHaveTextContent("This visit was deleted.");
    expect(screen.getByLabelText(/^Note/)).toHaveValue("Queue early");
    expect(screen.getByRole("button", { name: "Save visit" })).toBeDisabled();
    expect(tab("Been (0)")).toBeInTheDocument();
  });

  it("says when the place is not stored yet, and saves the same visit on the next try", async () => {
    let known = false;
    const api = stubApi({
      saved: [koya],
      override: (call) =>
        call === "POST visits" && !known
          ? Response.json({ error: "unknown place" }, { status: 404 })
          : undefined,
    });
    render(<Page />);
    await screen.findByTestId("card-koya");
    await press("Rate a visit to Koya");
    await userEvent.type(screen.getByLabelText("Name of dish 1"), "Udon");
    await press("Save visit");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This place is not stored yet. Try again in a moment.",
    );
    known = true;
    await press("Save again");
    expect(await screen.findByRole("tab", { name: "Been (1)" })).toBeInTheDocument();
    const [first, second] = api.bodies("POST visits");
    expect(second).toEqual(first);
    expect(second.visit.items).toEqual([{ kind: "dish", name: "Udon", stars: null }]);
  });

  it("ignores the late answer of an older save, also after the visit is deleted", async () => {
    const slow = [later(), later()];
    const waiting = [slow[0].response, undefined, slow[1].response];
    stubApi({
      saved: [koya],
      visits: [visit("v1", "koya", "2026-12-14", { note: "Stored" })],
      override: (call) => (call === "POST visits" ? waiting.shift() : undefined),
    });
    const abandonEdit = async () => {
      await press("Edit visit on 14 Dec 2026");
      await press("Save visit");
      await userEvent.keyboard("{Escape}");
      await press("Close anyway");
    };
    render(<Page />);
    await screen.findByRole("tab", { name: "Been (1)" });
    await openCard("koya");
    await abandonEdit();
    await press("Edit visit on 14 Dec 2026");
    await userEvent.type(screen.getByLabelText(/^Note/), " twice");
    await press("Save visit");
    expect(await overlay().findByText("Stored twice")).toBeInTheDocument();
    await slow[0].answer({ visit: visit("v1", "koya", "2026-12-14", { note: "Old" }) });
    expect(overlay().getByText("Stored twice")).toBeInTheDocument();

    await abandonEdit();
    await press("Delete visit on 14 Dec 2026");
    await press("Delete");
    await screen.findByRole("tab", { name: "Been (0)" });
    await slow[1].answer({ visit: visit("v1", "koya", "2026-12-14") });
    expect(tab("Been (0)")).toBeInTheDocument();
  });

  it("does not bring back a visit found deleted when an older save answers", async () => {
    const slow = later();
    const answers = [slow.response, Response.json({ error: "not found" }, { status: 404 })];
    stubApi({
      saved: [koya],
      visits: [visit("v1", "koya", "2026-12-14")],
      override: (call) => (call === "POST visits" ? answers.shift() : undefined),
    });
    render(<Page />);
    await screen.findByRole("tab", { name: "Been (1)" });
    await openCard("koya");
    await press("Edit visit on 14 Dec 2026");
    await press("Save visit");
    await userEvent.keyboard("{Escape}");
    await press("Close anyway");
    await press("Edit visit on 14 Dec 2026");
    await press("Save visit");
    await screen.findByRole("tab", { name: "Been (0)" });
    await slow.answer({ visit: visit("v1", "koya", "2026-12-14") });
    expect(tab("Been (0)")).toBeInTheDocument();
  });

  it("says when deleting failed and deletes on the next try", async () => {
    let broken = true;
    stubApi({
      saved: [koya],
      visits: [visit("v1", "koya", "2026-12-14")],
      override: (call) =>
        call === "POST visits/delete" && broken ? Response.json({}, { status: 500 }) : undefined,
    });
    render(<Page />);
    await screen.findByRole("tab", { name: "Been (1)" });
    await openCard("koya");
    await press("Delete visit on 14 Dec 2026");
    await press("Delete");
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not delete your visit. Try again.");
    expect(tab("Been (1)")).toBeInTheDocument();
    broken = false;
    await press("Delete");
    expect(await screen.findByRole("tab", { name: "Been (0)" })).toBeInTheDocument();
  });

  it("closes only the form with Esc and gives the focus back", async () => {
    stubApi({ saved: [koya] });
    render(<Page />);
    await screen.findByTestId("card-koya");
    await openCard("koya");
    await press("Rate a visit");
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Rate Koya" })).toBeNull();
    expect(overlay().getByRole("button", { name: "Rate a visit" })).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByTestId("detail-overlay")).toBeNull();
  });

  it("keeps a reopened form and its text when the abandoned save of that visit lands", async () => {
    const slow = later();
    stubApi({
      saved: [koya],
      visits: [visit("v1", "koya", "2026-12-14")],
      override: (call) => (call === "POST visits" ? slow.response : undefined),
    });
    render(<Page />);
    await screen.findByRole("tab", { name: "Been (1)" });
    await openCard("koya");
    await press("Edit visit on 14 Dec 2026");
    await press("Save visit");
    await userEvent.keyboard("{Escape}");
    await press("Close anyway");
    await press("Edit visit on 14 Dec 2026");
    await userEvent.type(screen.getByLabelText(/^Note/), "typed later");
    await slow.answer({ visit: visit("v1", "koya", "2026-12-14", { note: "First save" }) });
    expect(overlay().getByText("First save")).toBeInTheDocument();
    expect(screen.getByLabelText(/^Note/)).toHaveValue("typed later");
  });

  it("offers no rating on the chat's demo places", async () => {
    stubApi({ results: [PLACES[0]] });
    render(<Page />);
    await userEvent.type(screen.getByLabelText("Search places"), "fogo{Enter}");
    await screen.findByTestId(`card-${PLACES[0].id}`);
    expect(screen.queryByRole("button", { name: /^Rate/ })).toBeNull();
  });
});

describe("while the database wakes", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

  it("says so on Been, then shows the visits without a click", async () => {
    let awake = false;
    stubApi({
      visits: [visit("v1", "koya", "2026-12-14")],
      rated: [koya],
      override: (call) =>
        call.startsWith("GET visits") && !awake ? Response.json({}, { status: 503 }) : undefined,
    });
    render(<Page />);
    await pass(0);
    fireEvent.click(tab("Been"));
    expect(screen.getByRole("status")).toHaveTextContent("Waking up your visits…");
    awake = true;
    await pass(3_000);
    expect(cardIds()).toEqual(["koya"]);
  });

  it("repeats a save answered 503 or 502 with the same id until it is stored", async () => {
    const refusals = [503, 502];
    const api = stubApi({
      saved: [koya],
      override: (call) => {
        const status = call === "POST visits" && refusals.shift();
        return status ? Response.json({}, { status }) : undefined;
      },
    });
    render(<Page />);
    await pass(0);
    click("Rate a visit to Koya");
    click("Save visit");
    await pass(0);
    expect(screen.getByRole("button", { name: "Saving…" })).toBeInTheDocument();
    expect(screen.getByLabelText("Name of dish 1")).toBeDisabled();
    await pass(6_000);
    expect(screen.queryByRole("dialog")).toBeNull();
    const sent = api.bodies("POST visits");
    expect(sent).toHaveLength(3);
    expect(new Set(sent.map((s) => `${s.visit.id} ${s.isNew}`)).size).toBe(1);
  });

  it("keeps everything typed after 90 seconds and saves the same visit again", async () => {
    let awake = false;
    const api = stubApi({
      saved: [koya],
      override: (call) =>
        call === "POST visits" && !awake ? Response.json({}, { status: 503 }) : undefined,
    });
    render(<Page />);
    await pass(0);
    click("Rate a visit to Koya");
    fireEvent.change(screen.getByLabelText("Name of dish 1"), { target: { value: "Udon" } });
    click("Save visit");
    await pass(90_000);
    expect(screen.getByRole("alert")).toHaveTextContent("Could not save your visit.");
    expect(screen.getByLabelText("Name of dish 1")).toHaveValue("Udon");
    expect(tab("Want to try (1)")).toBeInTheDocument();
    awake = true;
    click("Save again");
    await pass(0);
    expect(screen.getByText("Koya moved from Want to try to Been.")).toBeInTheDocument();
    expect(new Set(api.bodies("POST visits").map((s) => s.visit.id)).size).toBe(1);
  });

  it("says that closing cannot take a save back, and stops repeating it", async () => {
    const api = stubApi({
      saved: [koya],
      override: (call) => (call === "POST visits" ? Response.json({}, { status: 503 }) : undefined),
    });
    render(<Page />);
    await pass(0);
    click("Rate a visit to Koya");
    click("Save visit");
    await pass(0);
    click("Close");
    expect(
      screen.getByText("Still saving. Close anyway? Your visit may still be stored."),
    ).toBeInTheDocument();
    click("Close anyway");
    await pass(30_000);
    expect(api.count("POST visits")).toBe(1);
  });
});
````

- [ ] **Step 3: `frontend/app/rating-sheet.test.tsx` (replace the whole file)**

````tsx file=frontend/app/rating-sheet.test.tsx
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RatingSheet } from "./rating-sheet";
import type { Visit } from "./visits";

const blank: Visit = {
  id: "v1",
  placeId: "p1",
  visitedOn: "2026-12-19",
  restaurant: null,
  vibe: null,
  staff: null,
  service: null,
  note: null,
  items: [],
};

function setup(props: Partial<Parameters<typeof RatingSheet>[0]> = {}) {
  const onSave = vi.fn().mockResolvedValue(undefined);
  const onClose = vi.fn();
  render(
    <RatingSheet placeName="Sabor" visit={blank} isNew onSave={onSave} onClose={onClose} {...props} />,
  );
  return { onSave, onClose };
}

const saveButton = () => screen.getByRole("button", { name: "Save visit" });
const star = (group: string, name: string) =>
  within(screen.getByRole("radiogroup", { name: group })).getByRole("radio", { name });
const question = () => screen.queryByRole("alertdialog", { name: "Discard what you entered?" });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 19, 12) });
});
afterEach(() => void vi.useRealTimers());

describe("RatingSheet", () => {
  it("saves what was entered: trimmed, dishes first, without the empty lines", async () => {
    const { onSave } = setup();
    await userEvent.type(screen.getByLabelText("Name of dish 1"), " Black daal ");
    expect(screen.getByLabelText("Name of dish 1")).toHaveValue(" Black daal ");
    await userEvent.click(star("Stars for Black daal", "5 stars"));
    await userEvent.click(screen.getByRole("button", { name: "Add a cocktail" }));
    await userEvent.type(screen.getByLabelText("Name of cocktail 1"), "Negroni");
    await userEvent.click(screen.getByRole("button", { name: "Add a dish" }));
    await userEvent.type(screen.getByLabelText("Name of dish 2"), "Naan");
    await userEvent.click(screen.getByRole("button", { name: "Add a dish" }));
    await userEvent.click(star("Vibe", "1 star"));
    await userEvent.type(screen.getByLabelText(/^Note/), "  ");
    fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2026-12-14" } });
    await userEvent.click(saveButton());
    expect(onSave.mock.calls[0][0]).toEqual({
      ...blank,
      visitedOn: "2026-12-14",
      vibe: 1,
      items: [
        { kind: "dish", name: "Black daal", stars: 5 },
        { kind: "dish", name: "Naan", stars: null },
        { kind: "cocktail", name: "Negroni", stars: null },
      ],
    });
  });

  it("saves a visit with only a date", async () => {
    const { onSave } = setup();
    await userEvent.click(saveButton());
    expect(onSave.mock.calls[0][0]).toEqual(blank);
  });

  it("blocks Save while a line has stars but no name", async () => {
    setup();
    await userEvent.click(star("Stars for dish 1", "4 stars"));
    expect(saveButton()).toBeDisabled();
    expect(screen.getByText("Give every line with stars a name.")).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Name of dish 1"), "Naan");
    expect(saveButton()).toBeEnabled();
  });

  it("refuses no date and a future date, and takes today", () => {
    setup();
    const date = screen.getByLabelText("Date");
    expect(date).toHaveAttribute("max", "2026-12-19");
    fireEvent.change(date, { target: { value: "2026-12-20" } });
    expect(screen.getByText("The date cannot be in the future.")).toBeInTheDocument();
    expect(saveButton()).toBeDisabled();
    fireEvent.change(date, { target: { value: "" } });
    expect(screen.getByText("Enter the date of your visit.")).toBeInTheDocument();
    expect(saveButton()).toBeDisabled();
    fireEvent.change(date, { target: { value: "2026-12-19" } });
    expect(saveButton()).toBeEnabled();
  });

  it("still saves a stored visit dated tomorrow, as after a flight west", () => {
    setup({ visit: { ...blank, visitedOn: "2026-12-20" }, isNew: false });
    expect(saveButton()).toBeEnabled();
    fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2026-12-21" } });
    expect(saveButton()).toBeDisabled();
  });

  it("stops at 40 lines", () => {
    const items = Array.from({ length: 39 }, (_, i) => ({
      kind: "dish" as const,
      name: `Dish ${i}`,
      stars: null,
    }));
    setup({ visit: { ...blank, items }, isNew: false });
    fireEvent.click(screen.getByRole("button", { name: "Add a cocktail" }));
    expect(screen.queryByRole("button", { name: /^Add a/ })).toBeNull();
  });

  it("closes at once when nothing was changed, whatever the key order of the stored visit", async () => {
    const stored = { ...blank, items: [{ stars: 5, name: "Naan", kind: "dish" as const }] };
    const { onClose } = setup({ visit: stored, isNew: false });
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it.each([
    ["the close button", () => userEvent.click(screen.getByRole("button", { name: "Close" }))],
    ["Esc", () => userEvent.keyboard("{Escape}")],
    ["a click outside", () => userEvent.click(screen.getByRole("dialog").parentElement!)],
  ])("asks before %s discards a changed form", async (_, close) => {
    const { onClose } = setup();
    await userEvent.type(screen.getByLabelText("Name of dish 1"), "Naan");
    await close();
    expect(question()).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Keep editing" })).toHaveFocus();
    await userEvent.keyboard("{Escape}");
    expect(question()).toBeNull();
    expect(screen.getByLabelText("Name of dish 1")).toHaveValue("Naan");
    expect(onClose).not.toHaveBeenCalled();
    await close();
    await userEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("keeps the Tab key inside the form", async () => {
    setup();
    const close = screen.getByRole("button", { name: "Close" });
    expect(screen.getByRole("dialog", { name: "Rate Sabor" })).toHaveFocus();
    await userEvent.tab({ shift: true });
    expect(saveButton()).toHaveFocus();
    await userEvent.tab();
    expect(close).toHaveFocus();
  });
});

describe("star control", () => {
  it("clears the selected star when it is pressed again, and fills up to the value", async () => {
    setup();
    await userEvent.click(star("Vibe", "4 stars"));
    expect(star("Vibe", "4 stars")).toBeChecked();
    expect(star("Vibe", "3 stars")).not.toBeChecked();
    expect(screen.getByRole("radiogroup", { name: "Vibe" })).toHaveTextContent("★★★★☆");
    await userEvent.click(star("Vibe", "4 stars"));
    expect(screen.getByRole("radiogroup", { name: "Vibe" })).toHaveTextContent("☆☆☆☆☆");
  });

  it("is one Tab stop, moves with the arrow keys, wraps, and clears with Space", async () => {
    setup();
    star("Vibe", "1 star").focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(star("Vibe", "2 stars")).toBeChecked();
    expect(star("Vibe", "2 stars")).toHaveFocus();
    await userEvent.keyboard("{ArrowLeft}{ArrowLeft}");
    expect(star("Vibe", "5 stars")).toBeChecked();
    await userEvent.keyboard(" ");
    expect(star("Vibe", "5 stars")).not.toBeChecked();
    await userEvent.keyboard("{ArrowLeft}");
    expect(star("Vibe", "4 stars")).toBeChecked();
    await userEvent.tab();
    expect(star("Staff friendliness", "1 star")).toHaveFocus();
  });
});
````

- [ ] **Step 4: `frontend/app/board-tabs.test.tsx`**

````diff
diff --git a/frontend/app/board-tabs.test.tsx b/frontend/app/board-tabs.test.tsx
--- a/frontend/app/board-tabs.test.tsx
+++ b/frontend/app/board-tabs.test.tsx
@@ -55,13 +55,25 @@ describe("Board tabs", () => {
     await userEvent.keyboard("{ArrowRight}");
     expect(onTab).toHaveBeenLastCalledWith("saved");
     await userEvent.keyboard("{ArrowLeft}");
-    expect(onTab).toHaveBeenLastCalledWith("saved");
+    expect(onTab).toHaveBeenLastCalledWith("been");
     await userEvent.keyboard("{End}");
-    expect(onTab).toHaveBeenLastCalledWith("saved");
+    expect(onTab).toHaveBeenLastCalledWith("been");
     await userEvent.keyboard("{Home}");
     expect(onTab).toHaveBeenLastCalledWith("results");
   });
 
+  it("reaches each of the three tabs with the arrow keys and wraps at the end", async () => {
+    const onTab = vi.fn();
+    const { rerender } = render(board({ tab: "saved", onTab }));
+    screen.getByRole("tab", { name: "Want to try (2)" }).focus();
+    await userEvent.keyboard("{ArrowRight}");
+    expect(onTab).toHaveBeenLastCalledWith("been");
+    rerender(board({ tab: "been", onTab }));
+    expect(screen.getByRole("tab", { name: "Been" })).toHaveFocus();
+    await userEvent.keyboard("{ArrowRight}");
+    expect(onTab).toHaveBeenLastCalledWith("results");
+  });
+
   it("reports the tab the user taps", async () => {
     const onTab = vi.fn();
     render(board({ onTab }));
````

- [ ] **Step 5: `frontend/app/detail-overlay.test.tsx`**

````diff
diff --git a/frontend/app/detail-overlay.test.tsx b/frontend/app/detail-overlay.test.tsx
--- a/frontend/app/detail-overlay.test.tsx
+++ b/frontend/app/detail-overlay.test.tsx
@@ -61,10 +61,53 @@ describe("DetailOverlay", () => {
     expect(screen.getByText("Google Maps")).toBeInTheDocument();
   });
 
-  it("calls onRate from the Rate this visit button", async () => {
+  it("tells two visits on one day apart and leaves out what has no stars", async () => {
+    const stored = {
+      placeId: sabor.id,
+      visitedOn: "2026-12-14",
+      restaurant: 4,
+      vibe: null,
+      staff: null,
+      service: null,
+      note: null,
+      items: [],
+    };
+    const visits = [
+      { ...stored, id: "v2" },
+      { ...stored, id: "v1" },
+    ];
+    const onDelete = vi.fn().mockResolvedValue(undefined);
+    render(
+      <DetailOverlay
+        place={{ ...sabor, source: "google" }}
+        onClose={vi.fn()}
+        onRate={vi.fn()}
+        visits={visits}
+        visitsStatus="loaded"
+        visitActions={{ onEdit: vi.fn(), onDelete, onRetry: vi.fn() }}
+      />,
+    );
+    expect(screen.getAllByText("Restaurant")).toHaveLength(2);
+    expect(screen.queryByText("Vibe")).toBeNull();
+    await userEvent.click(screen.getByRole("button", { name: "Delete visit on 14 Dec 2026, 2 of 2" }));
+    expect(
+      screen.getByRole("alertdialog", {
+        name: "14 Dec 2026, 2 of 2. Delete this visit? This cannot be undone.",
+      }),
+    ).toBeInTheDocument();
+    await userEvent.click(screen.getByRole("button", { name: "Delete" }));
+    expect(onDelete.mock.calls[0][0]).toBe(visits[1]);
+  });
+
+  it("offers a rating for a place from Google, never for a demo place", async () => {
     const onRate = vi.fn();
-    render(<DetailOverlay place={sabor} onClose={vi.fn()} onRate={onRate} />);
-    await userEvent.click(screen.getByRole("button", { name: "Rate this visit" }));
+    const visitActions = { onEdit: vi.fn(), onDelete: vi.fn(), onRetry: vi.fn() };
+    const props = { onClose: vi.fn(), onRate, visitsStatus: "loaded" as const, visitActions };
+    const { rerender } = render(<DetailOverlay {...props} place={sabor} />);
+    expect(screen.queryByRole("button", { name: /^Rate/ })).toBeNull();
+    rerender(<DetailOverlay {...props} place={{ ...sabor, source: "google" }} />);
+    expect(screen.getByText("No visits yet.")).toBeInTheDocument();
+    await userEvent.click(screen.getByRole("button", { name: "Rate a visit" }));
     expect(onRate).toHaveBeenCalled();
   });
 });
````

- [ ] **Step 6: `frontend/app/page-bookmarks.test.tsx`**

````diff
diff --git a/frontend/app/page-bookmarks.test.tsx b/frontend/app/page-bookmarks.test.tsx
--- a/frontend/app/page-bookmarks.test.tsx
+++ b/frontend/app/page-bookmarks.test.tsx
@@ -293,10 +293,11 @@ describe("Page bookmarks", () => {
       const fetchMock = stubApi(asleep);
       const { unmount } = render(<Page />);
       await pass(3_000);
-      expect(fetchMock).toHaveBeenCalledTimes(2);
+      const calls = fetchMock.mock.calls.length;
+      expect(calls).toBeGreaterThan(2);
       unmount();
       await pass(30_000);
-      expect(fetchMock).toHaveBeenCalledTimes(2);
+      expect(fetchMock).toHaveBeenCalledTimes(calls);
     });
   });
 
@@ -324,8 +325,8 @@ describe("Page bookmarks", () => {
     stubApi(() => Response.json({ places: [older] }));
     render(<Page />);
     const overlay = await openCard("kept-one");
-    await userEvent.click(overlay.getByRole("button", { name: "Rate this visit" }));
-    expect(within(screen.getByRole("dialog")).getByText("Google Maps")).toBeInTheDocument();
+    await userEvent.click(overlay.getByRole("button", { name: "Rate a visit" }));
+    expect(within(screen.getByRole("dialog", { name: "Rate Kept One" })).getByText("Google Maps")).toBeInTheDocument();
   });
 
   it("refreshes a saved place in the open view and on the list", async () => {
````

- [ ] **Step 7: `frontend/app/page.test.tsx`**

````diff
diff --git a/frontend/app/page.test.tsx b/frontend/app/page.test.tsx
--- a/frontend/app/page.test.tsx
+++ b/frontend/app/page.test.tsx
@@ -25,7 +25,9 @@ describe("Page shell", () => {
       "fetch",
       vi.fn((input: RequestInfo | URL) =>
         Promise.resolve(
-          String(input) === "/api/bookmarks" ? Response.json({ places: [] }) : answers.shift()!,
+          String(input) === "/api/searches"
+            ? answers.shift()!
+            : Response.json({ places: [], visits: [] }),
         ),
       ),
     );
````

- [ ] **Step 8: `frontend/e2e/fake-api.mjs`**

````diff
diff --git a/frontend/e2e/fake-api.mjs b/frontend/e2e/fake-api.mjs
--- a/frontend/e2e/fake-api.mjs
+++ b/frontend/e2e/fake-api.mjs
@@ -4,7 +4,9 @@
 // 1.5 s; one containing "fail" gets 502. GET and POST /api/bookmarks keep a
 // per-user list in memory (404 for a place the searches never returned).
 // The first GET of the user "e2e-waking" gets 503, like a sleeping database.
-// POST /api/bookmarks/refresh gives a saved place a newer date.
+// POST /api/bookmarks/refresh gives a saved or rated place a newer date.
+// /api/visits follows the real api: every key required, the visit answered as
+// stored, 404 for the edit of a visit that is gone.
 // Port: E2E_API_PORT (default 3918).
 import { createServer } from "node:http";
 
@@ -36,16 +38,11 @@ function json(response, status, body) {
 const known = [place("ramen-one", "Ramen One"), place("ramen-two", "Ramen Two")];
 // Saved places per signed-in user, newest first; they last as long as the server.
 const saved = new Map();
+// Visits per signed-in user, in the order they were created.
+const visits = new Map();
 let asleep = true;
 
-function bookmarks(request, response) {
-  const user = request.headers["x-ms-client-principal-id"];
-  if (!user) return json(response, 401, { error: "sign-in required" });
-  if (request.method === "GET" && user === "e2e-waking" && asleep) {
-    asleep = false;
-    return json(response, 503, { error: "bookmarks unavailable" });
-  }
-  if (request.method === "GET") return json(response, 200, { places: saved.get(user) ?? [] });
+function withBody(request, response, answer) {
   let raw = "";
   request.on("data", (chunk) => (raw += chunk));
   request.on("end", () => {
@@ -55,6 +52,19 @@ function bookmarks(request, response) {
     } catch {
       return json(response, 422, { error: "invalid body" });
     }
+    answer(body);
+  });
+}
+
+function bookmarks(request, response) {
+  const user = request.headers["x-ms-client-principal-id"];
+  if (!user) return json(response, 401, { error: "sign-in required" });
+  if (request.method === "GET" && user === "e2e-waking" && asleep) {
+    asleep = false;
+    return json(response, 503, { error: "bookmarks unavailable" });
+  }
+  if (request.method === "GET") return json(response, 200, { places: saved.get(user) ?? [] });
+  withBody(request, response, (body) => {
     const found = known.find((p) => p.id === body.placeId);
     if (body.saved === true && !found) return json(response, 404, { error: "unknown place" });
     const rest = (saved.get(user) ?? []).filter((p) => p.id !== body.placeId);
@@ -66,11 +76,11 @@ function bookmarks(request, response) {
 function refresh(request, response) {
   const user = request.headers["x-ms-client-principal-id"];
   if (!user) return json(response, 401, { error: "sign-in required" });
-  let raw = "";
-  request.on("data", (chunk) => (raw += chunk));
-  request.on("end", () => {
+  withBody(request, response, ({ placeId }) => {
     const list = saved.get(user) ?? [];
-    const found = list.find((p) => p.id === JSON.parse(raw).placeId);
+    const rated = (visits.get(user) ?? []).some((v) => v.placeId === placeId);
+    const found =
+      list.find((p) => p.id === placeId) ?? (rated && known.find((p) => p.id === placeId));
     if (!found) return json(response, 404, { error: "not saved" });
     const fresh = { ...found, updatedAt: "2026-12-13T12:00:00+00:00" };
     saved.set(user, list.map((p) => (p === found ? fresh : p)));
@@ -78,6 +88,63 @@ function refresh(request, response) {
   });
 }
 
+const VISIT_KEYS = [
+  "id", "placeId", "visitedOn", "restaurant", "vibe", "staff", "service", "note", "items",
+];
+
+function newestFirst(user) {
+  return [...(visits.get(user) ?? [])]
+    .reverse()
+    .sort((a, b) => b.visitedOn.localeCompare(a.visitedOn));
+}
+
+function saveVisit(user, { isNew, visit }, response) {
+  const missing = VISIT_KEYS.find((key) => visit?.[key] === undefined);
+  if (missing) return json(response, 422, { error: `invalid ${missing}` });
+  const list = visits.get(user) ?? [];
+  const id = visit.id.toLowerCase();
+  const old = list.find((v) => v.id === id);
+  if (!isNew && !old) return json(response, 404, { error: "not found" });
+  if (old && old.placeId !== visit.placeId) return json(response, 422, { error: "invalid placeId" });
+  if (!known.some((p) => p.id === visit.placeId)) {
+    return json(response, 404, { error: "unknown place" });
+  }
+  const stored = {
+    ...visit,
+    id,
+    note: visit.note?.trim() || null,
+    items: visit.items
+      .map((item) => ({ ...item, name: item.name.trim() }))
+      .filter((item) => item.name || item.stars !== null),
+  };
+  visits.set(user, old ? list.map((v) => (v === old ? stored : v)) : [...list, stored]);
+  if (isNew) {
+    saved.set(user, (saved.get(user) ?? []).filter((p) => p.id !== visit.placeId));
+  }
+  json(response, 200, { visit: stored });
+}
+
+function visitRoutes(request, response) {
+  const user = request.headers["x-ms-client-principal-id"];
+  if (!user) return json(response, 401, { error: "sign-in required" });
+  const route = `${request.method} ${request.url}`;
+  if (route === "GET /api/visits") return json(response, 200, { visits: newestFirst(user) });
+  if (route === "GET /api/visits/places") {
+    const ids = [...new Set(newestFirst(user).map((v) => v.placeId))];
+    return json(response, 200, { places: ids.map((id) => known.find((p) => p.id === id)) });
+  }
+  if (route === "POST /api/visits") {
+    return withBody(request, response, (body) => saveVisit(user, body, response));
+  }
+  if (route === "POST /api/visits/delete") {
+    return withBody(request, response, ({ id }) => {
+      visits.set(user, (visits.get(user) ?? []).filter((v) => v.id !== id));
+      json(response, 200, { id });
+    });
+  }
+  return json(response, 404, { error: "not found" });
+}
+
 const server = createServer((request, response) => {
   if (request.method === "GET" && request.url === "/health") {
     return json(response, 200, { ok: true });
@@ -88,6 +155,7 @@ const server = createServer((request, response) => {
   if (request.url === "/api/bookmarks" && ["GET", "POST"].includes(request.method ?? "")) {
     return bookmarks(request, response);
   }
+  if (request.url?.startsWith("/api/visits")) return visitRoutes(request, response);
   if (request.method !== "POST" || request.url !== "/api/searches") {
     return json(response, 404, { error: "not found" });
   }
````

- [ ] **Step 9: `frontend/e2e/selectors.ts`**

````diff
diff --git a/frontend/e2e/selectors.ts b/frontend/e2e/selectors.ts
--- a/frontend/e2e/selectors.ts
+++ b/frontend/e2e/selectors.ts
@@ -35,9 +35,28 @@ export const savedStatusLine = (page: Page) => page.getByRole("status");
 export const openChatButton = (page: Page) => page.getByRole("button", { name: "Open chat" });
 export const closeChatButton = (page: Page) => page.getByRole("button", { name: "Close chat" });
 export const routeMap = (page: Page) => page.getByRole("img", { name: /^Route from / });
-export const rateButton = (page: Page) => page.getByRole("button", { name: "Rate this visit" });
-export const ratingSheet = (page: Page) => page.getByRole("dialog", { name: /^Rate / });
-export const detailOverlay =(page: Page) => page.getByTestId("detail-overlay");
+export const beenTab = (page: Page, count: number) =>
+  page.getByRole("tab", { name: `Been (${count})` });
+export const boardTabs = (page: Page) => page.getByRole("tab");
+export const youLine = (page: Page, id: string) => card(page, id).getByTestId("you-line");
+export const rateButton = (page: Page, placeName: string) =>
+  page.getByRole("button", { name: new RegExp(`^Rate (a|another) visit to ${placeName}$`) });
+export const editVisitButton = (page: Page) => page.getByRole("button", { name: /^Edit visit on/ });
+export const deleteVisitButton = (page: Page) =>
+  page.getByRole("button", { name: /^Delete visit on/ });
+export const deleteQuestion = (page: Page) =>
+  page.getByRole("alertdialog", { name: /Delete this visit\? This cannot be undone\.$/ });
+export const confirmDelete = (page: Page) =>
+  deleteQuestion(page).getByRole("button", { name: "Delete" });
+export const ratingSheet = (page: Page) =>
+  page.getByRole("dialog", { name: /^(Rate|Edit your visit to) / });
+export const star = (page: Page, group: string, name: string) =>
+  page.getByRole("radiogroup", { name: group }).getByRole("radio", { name });
+export const dishName = (page: Page) => page.getByLabel("Name of dish 1");
+export const addDishButton = (page: Page) => page.getByRole("button", { name: "Add a dish" });
+export const visitNote = (page: Page) => page.getByLabel(/^Note/);
+export const saveVisitButton = (page: Page) => page.getByRole("button", { name: "Save visit" });
+export const detailOverlay = (page: Page) => page.getByTestId("detail-overlay");
 export const comparePanel = (page: Page) => page.getByTestId("compare-panel");
 export const closeButton = (scope: Locator) => scope.getByRole("button", { name: "Close" });
 export const lastChild = (scope: Locator) => scope.locator("> :last-child");
````

- [ ] **Step 10: `frontend/e2e/mobile.spec.ts`**

````diff
diff --git a/frontend/e2e/mobile.spec.ts b/frontend/e2e/mobile.spec.ts
--- a/frontend/e2e/mobile.spec.ts
+++ b/frontend/e2e/mobile.spec.ts
@@ -1,5 +1,8 @@
 import { expect, test } from "@playwright/test";
 import {
+  addDishButton,
+  beenTab,
+  boardTabs,
   card,
   cardOpenButton,
   chatChips,
@@ -16,7 +19,9 @@ import {
   rateButton,
   ratingSheet,
   routeMap,
+  searchInput,
   selectCheckbox,
+  star,
 } from "./selectors";
 
 const FOGO = "fogo-de-chao-bishopsgate";
@@ -29,7 +34,7 @@ async function pageScrollsSideways(page: import("@playwright/test").Page) {
   return page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
 }
 
-test("phone layout: one column, chat sheet, overlay, route, compare and rating sheet fit", async ({
+test("phone layout: one column, chat sheet, overlay, route, and compare fit", async ({
   page,
 }) => {
   await page.goto("/");
@@ -71,14 +76,6 @@ test("phone layout: one column, chat sheet, overlay, route, compare and rating s
   expect(mapBox.x).toBeGreaterThanOrEqual(0);
   expect(mapBox.x + mapBox.width).toBeLessThanOrEqual(WIDTH);
 
-  await rateButton(page).click();
-  const sheet = ratingSheet(page);
-  await expect(sheet).toBeVisible();
-  const sheetBox = (await sheet.boundingBox())!;
-  expect(sheetBox.x + sheetBox.width).toBeLessThanOrEqual(WIDTH);
-  expect(sheetBox.height).toBeLessThanOrEqual(HEIGHT);
-  expect(await pageScrollsSideways(page)).toBe(false);
-  await closeButton(sheet).click();
   await closeButton(detailOverlay(page)).click();
 
   await selectCheckbox(page, "Sabor").check();
@@ -90,3 +87,29 @@ test("phone layout: one column, chat sheet, overlay, route, compare and rating s
   expect(compareBox.x + compareBox.width).toBeLessThanOrEqual(WIDTH);
   expect(await pageScrollsSideways(page)).toBe(false);
 });
+
+test("phone layout: the three tabs and the rating form fit", async ({ page }) => {
+  await page.goto("/");
+  await expect(beenTab(page, 0)).toBeVisible();
+  await expect(boardTabs(page)).toHaveCount(3);
+  for (const tab of await boardTabs(page).all()) {
+    const box = (await tab.boundingBox())!;
+    expect(box.x + box.width).toBeLessThanOrEqual(WIDTH);
+  }
+
+  await searchInput(page).fill("ramen");
+  await searchInput(page).press("Enter");
+  await rateButton(page, "Ramen One").click();
+  const sheet = ratingSheet(page);
+  const sheetBox = (await sheet.boundingBox())!;
+  expect(sheetBox.x).toBeGreaterThanOrEqual(0);
+  expect(sheetBox.x + sheetBox.width).toBeLessThanOrEqual(WIDTH);
+  expect(sheetBox.height).toBeLessThanOrEqual(HEIGHT);
+  await addDishButton(page).click();
+  expect(await sheet.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(false);
+  expect(await pageScrollsSideways(page)).toBe(false);
+
+  const thumb = (await star(page, "Staff friendliness", "5 stars").boundingBox())!;
+  expect(thumb.width).toBeGreaterThanOrEqual(36);
+  expect(thumb.height).toBeGreaterThanOrEqual(44);
+});
````

- [ ] **Step 11: `frontend/e2e/visits.spec.ts` (new file)**

````ts file=frontend/e2e/visits.spec.ts
import { expect, test } from "@playwright/test";
import {
  beenTab,
  card,
  cardOpenButton,
  closeButton,
  confirmDelete,
  deleteVisitButton,
  detailOverlay,
  dishName,
  editVisitButton,
  rateButton,
  ratingSheet,
  savedTab,
  saveVisitButton,
  star,
  visitNote,
  youLine,
} from "./selectors";

// The fake api keeps visits per user, so this test has a user of its own.
test.use({ extraHTTPHeaders: { "x-ms-client-principal-id": "e2e-visits" } });

test.afterEach(async ({ page }) => {
  const { visits } = await (await page.request.get("/api/visits")).json();
  for (const { id } of visits) await page.request.post("/api/visits/delete", { data: { id } });
  await page.request.post("/api/bookmarks", { data: { placeId: "ramen-one", saved: false } });
});

test("rate a place from Want to try, find it on Been after a reload, edit it, delete it", async ({
  page,
}) => {
  await page.request.post("/api/bookmarks", { data: { placeId: "ramen-one", saved: true } });
  await page.goto("/");
  await expect(beenTab(page, 0)).toBeVisible();
  await rateButton(page, "Ramen One").click();
  await star(page, "Restaurant", "4 stars").click();
  await dishName(page).fill("Tonkotsu");
  await star(page, "Stars for Tonkotsu", "5 stars").click();
  await saveVisitButton(page).click();
  await expect(ratingSheet(page)).toHaveCount(0);
  await expect(page.getByText("Ramen One moved from Want to try to Been.")).toBeVisible();

  await page.reload();
  await expect(savedTab(page, 0)).toBeVisible();
  await beenTab(page, 1).click();
  await expect(youLine(page, "ramen-one")).toContainText("★★★★☆");
  await expect(youLine(page, "ramen-one")).toContainText("1 visit, last");

  await cardOpenButton(page, "ramen-one").click();
  await expect(detailOverlay(page)).toContainText("Tonkotsu");
  await editVisitButton(page).click();
  await star(page, "Restaurant", "2 stars").click();
  await visitNote(page).fill("Too salty");
  await saveVisitButton(page).click();
  await expect(detailOverlay(page)).toContainText("Too salty");

  await deleteVisitButton(page).click();
  await confirmDelete(page).click();
  await expect(detailOverlay(page)).toContainText("No visits yet.");
  await closeButton(detailOverlay(page)).click();
  await expect(beenTab(page, 0)).toBeVisible();
  await expect(card(page, "ramen-one")).toHaveCount(0);
});
````

- [ ] **Step 12: run the unit tests, expect red**

```bash
cd frontend && npx vitest run
```

Expected: `Test Files  5 failed | 26 passed (31)` and `Tests  19 failed | 252 passed (271)`. `visits.test.tsx` does not load (`./visits` is missing); the 19 failures are in `rating-sheet`, `board-tabs`, `detail-overlay` and `page-bookmarks`. Nothing else fails.

- [ ] **Step 13: run the new browser tests on the old build, expect red**

```bash
cd frontend && npx playwright test visits mobile
```

Expected: `2 failed`, `1 passed`. Both failures wait for the tab `Been (0)`. The first phone test passes: it no longer opens the rating form.

## Task 2: visits, stars and the modal

- [ ] **Step 1: `frontend/app/bookmarks.ts`**

````diff
diff --git a/frontend/app/bookmarks.ts b/frontend/app/bookmarks.ts
--- a/frontend/app/bookmarks.ts
+++ b/frontend/app/bookmarks.ts
@@ -3,7 +3,10 @@ import type { PlaceResult } from "./types";
 const WAKE_RETRY_MS = 3_000;
 const WAKE_LIMIT_MS = 90_000;
 
-class Unavailable extends Error {}
+/** Worth another try: the api answered 503, which it does while the database wakes. */
+export class Unavailable extends Error {}
+
+export type LoadStatus = "loading" | "waking" | "failed" | "loaded";
 
 export async function fetchBookmarks(signal?: AbortSignal): Promise<PlaceResult[]> {
   const response = await fetch("/api/bookmarks", { signal });
@@ -15,25 +18,30 @@ export async function fetchBookmarks(signal?: AbortSignal): Promise<PlaceResult[
 }
 
 /** The api answers 503 while a sleeping database wakes, which takes up to
- * about a minute, so only that status is tried again. */
-export async function loadBookmarks(
+ * about a minute, so only `Unavailable` is tried again. */
+export async function untilAwake<T>(
+  run: () => Promise<T>,
   signal: AbortSignal,
-  onWaking: () => void,
-): Promise<PlaceResult[]> {
+  onWaking?: () => void,
+): Promise<T> {
   const deadline = Date.now() + WAKE_LIMIT_MS;
   for (;;) {
     try {
-      return await fetchBookmarks(signal);
+      return await run();
     } catch (error) {
       const retry = error instanceof Unavailable && Date.now() + WAKE_RETRY_MS < deadline;
       if (!retry || signal.aborted) throw error;
     }
-    onWaking();
+    onWaking?.();
     await new Promise((resolve) => setTimeout(resolve, WAKE_RETRY_MS));
     signal.throwIfAborted();
   }
 }
 
+export function loadBookmarks(signal: AbortSignal, onWaking: () => void): Promise<PlaceResult[]> {
+  return untilAwake(() => fetchBookmarks(signal), signal, onWaking);
+}
+
 export async function setBookmark(placeId: string, saved: boolean): Promise<void> {
   const response = await fetch("/api/bookmarks", {
     method: "POST",
````

- [ ] **Step 2: `frontend/app/visits.ts` (new file)**

````ts file=frontend/app/visits.ts
import { useEffect, useMemo, useRef, useState } from "react";
import { Unavailable, untilAwake, type LoadStatus } from "./bookmarks";
import type { PlaceResult } from "./types";

export type VisitItem = { kind: "dish" | "cocktail"; name: string; stars: number | null };

export type Visit = {
  id: string;
  placeId: string;
  /** The calendar day, as YYYY-MM-DD. */
  visitedOn: string;
  restaurant: number | null;
  vibe: number | null;
  staff: number | null;
  service: number | null;
  note: string | null;
  items: VisitItem[];
};

export const ASPECTS = [
  { key: "restaurant", label: "Restaurant" },
  { key: "vibe", label: "Vibe" },
  { key: "staff", label: "Staff friendliness" },
  { key: "service", label: "Service" },
] as const;

/** The edited visit no longer exists. */
export class VisitGone extends Error {}

/** The database does not have the place yet: the agent stores a place a moment after showing it. */
export class UnknownPlace extends Error {}

async function listFrom<T>(path: string, field: string, signal: AbortSignal): Promise<T[]> {
  const response = await fetch(path, { signal });
  if (response.status === 503) throw new Unavailable(`${path} failed: 503`);
  if (!response.ok) throw new Error(`${path} failed: ${response.status}`);
  const list = ((await response.json()) as Record<string, unknown>)[field];
  if (!Array.isArray(list)) throw new Error(`${path} failed: bad body`);
  return list as T[];
}

export const fetchVisits = (signal: AbortSignal) =>
  listFrom<Visit>("/api/visits", "visits", signal);

export const fetchRatedPlaces = (signal: AbortSignal) =>
  listFrom<PlaceResult>("/api/visits/places", "places", signal);

async function post(path: string, body: unknown): Promise<Response> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  // 502: the proxy stopped waiting. Both writes may safely run twice.
  if (response.status === 502 || response.status === 503) {
    throw new Unavailable(`${path} failed: ${response.status}`);
  }
  return response;
}

/** Returns the api's version of the visit: texts trimmed, empty lines dropped. */
export async function postVisit(visit: Visit, isNew: boolean): Promise<Visit> {
  const response = await post("/api/visits", { isNew, visit });
  if (response.status === 404) {
    const { error } = (await response.json()) as { error?: string };
    if (error === "unknown place") throw new UnknownPlace();
    if (error === "not found" && !isNew) throw new VisitGone();
  }
  if (!response.ok) throw new Error(`visit failed: ${response.status}`);
  const body = (await response.json()) as { visit?: Visit };
  if (!body.visit) throw new Error("visit failed: bad body");
  return body.visit;
}

export async function postVisitDelete(id: string): Promise<void> {
  const response = await post("/api/visits/delete", { id });
  if (!response.ok) throw new Error(`visit delete failed: ${response.status}`);
}

/** Puts a saved visit into a newest-first list. Visits carry no creation time,
 * so one that is new to its day goes before the others of that day. */
export function upsertVisit(list: Visit[], visit: Visit): Visit[] {
  if (list.some((v) => v.id === visit.id && v.visitedOn === visit.visitedOn)) {
    return list.map((v) => (v.id === visit.id ? visit : v));
  }
  const rest = list.filter((v) => v.id !== visit.id);
  const at = rest.findIndex((v) => v.visitedOn <= visit.visitedOn);
  return at === -1 ? [...rest, visit] : [...rest.slice(0, at), visit, ...rest.slice(at)];
}

/** Visits per place, the place with the latest visit first. */
export function byPlace(visits: Visit[]): Map<string, Visit[]> {
  const places = new Map<string, Visit[]>();
  for (const visit of visits) {
    places.set(visit.placeId, [...(places.get(visit.placeId) ?? []), visit]);
  }
  return places;
}

/** The person's own calendar day as YYYY-MM-DD. */
export function localDay(now = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${String(now.getDate()).padStart(2, "0")}`;
}

const DAY = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

export const dayLabel = (day: string) => DAY.format(new Date(`${day}T00:00:00Z`));

export function newVisit(placeId: string): Visit {
  return {
    id: crypto.randomUUID(),
    placeId,
    visitedOn: localDay(),
    restaurant: null,
    vibe: null,
    staff: null,
    service: null,
    note: null,
    items: [],
  };
}

/** The person's visits, and the cards of the rated places once Been is opened. */
export function useVisits() {
  const [visits, setVisits] = useState<Visit[]>([]);
  const [status, setStatus] = useState<LoadStatus>("loading");
  const [round, setRound] = useState(0);
  const [cards, setCards] = useState<PlaceResult[]>([]);
  const [cardsStatus, setCardsStatus] = useState<LoadStatus>("loading");
  const [cardsRound, setCardsRound] = useState(0);
  const [opened, setOpened] = useState(false);
  // Saves of one visit can overlap when a form is closed while it saves. The
  // api answers each with its own body, so an older answer must not win.
  const turns = useRef(0);
  const shown = useRef(new Map<string, number>());

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      try {
        const found = await untilAwake(() => fetchVisits(signal), signal, () => setStatus("waking"));
        if (signal.aborted) return;
        // Visits saved before the list arrived may be missing from it.
        setVisits((early) => early.reduce(upsertVisit, found));
        setStatus("loaded");
      } catch {
        if (!signal.aborted) setStatus("failed");
      }
    }
    void load();
    return () => controller.abort();
  }, [round]);

  const visitsByPlace = useMemo(() => byPlace(visits), [visits]);
  const cardOf = new Map(cards.map((card) => [card.id, card]));
  const missing = [...visitsByPlace.keys()].some((id) => !cardOf.has(id));
  const wantCards = opened && status === "loaded" && missing && cardsStatus !== "loaded";

  useEffect(() => {
    if (!wantCards) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      try {
        const found = await untilAwake(
          () => fetchRatedPlaces(signal),
          signal,
          () => setCardsStatus("waking"),
        );
        if (signal.aborted) return;
        setCards((own) => [...own, ...found.filter((f) => !own.some((o) => o.id === f.id))]);
        setCardsStatus("loaded");
      } catch {
        if (!signal.aborted) setCardsStatus("failed");
      }
    }
    void load();
    return () => controller.abort();
  }, [wantCards, cardsRound]);

  function retry() {
    if (status === "failed") {
      setStatus("loading");
      setRound((n) => n + 1);
    } else {
      setCardsStatus("loading");
      setCardsRound((n) => n + 1);
    }
  }

  /** `signal` ends the repeats, not a request under way: that one may still be stored. */
  async function save(place: PlaceResult, visit: Visit, isNew: boolean, signal: AbortSignal) {
    const turn = ++turns.current;
    try {
      const stored = await untilAwake(() => postVisit(visit, isNew), signal);
      if (turn < (shown.current.get(stored.id) ?? 0)) return;
      shown.current.set(stored.id, turn);
      setVisits((prev) => upsertVisit(prev, stored));
      setCards((prev) => (prev.some((p) => p.id === place.id) ? prev : [place, ...prev]));
    } catch (error) {
      if (error instanceof VisitGone) {
        shown.current.set(visit.id, ++turns.current);
        setVisits((prev) => prev.filter((v) => v.id !== visit.id));
      }
      throw error;
    }
  }

  async function remove(visit: Visit, signal: AbortSignal) {
    await untilAwake(() => postVisitDelete(visit.id), signal);
    shown.current.set(visit.id, ++turns.current);
    setVisits((prev) => prev.filter((v) => v.id !== visit.id));
  }

  const beenStatus: LoadStatus = status !== "loaded" || !missing ? status : cardsStatus;
  return {
    status,
    /** Undefined until loaded, so nothing is shown instead of something wrong. */
    byPlace: status === "loaded" ? visitsByPlace : undefined,
    beenStatus,
    beenPlaces: [...visitsByPlace.keys()].flatMap((id) => cardOf.get(id) ?? []),
    /** Also the cards of places whose last visit was just deleted. */
    cards,
    updateCards: setCards,
    openBeen: () => setOpened(true),
    retry,
    save,
    remove,
  };
}
````

- [ ] **Step 3: `frontend/app/stars.tsx` (new file)**

````tsx file=frontend/app/stars.tsx
const STARS = [1, 2, 3, 4, 5];

const starsLabel = (n: number) => (n === 1 ? "1 star" : `${n} stars`);

export function Stars({ value }: { value: number }) {
  return (
    <span role="img" aria-label={`${value} of 5 stars`} className="whitespace-nowrap text-forest">
      {"★".repeat(value)}
      <span className="text-muted">{"☆".repeat(5 - value)}</span>
    </span>
  );
}

/** One to five stars. Pressing the selected star clears it. */
export function StarInput({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number | null;
  onChange: (value: number | null) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="flex flex-shrink-0"
      onKeyDown={(event) => {
        const step = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[event.key];
        const radios = [...event.currentTarget.querySelectorAll<HTMLElement>("[role=radio]")];
        const at = radios.indexOf(event.target as HTMLElement);
        if (!step || at === -1) return;
        event.preventDefault();
        const next = (at + step + STARS.length) % STARS.length;
        radios[next].focus();
        onChange(STARS[next]);
      }}
    >
      {STARS.map((n) => {
        const filled = value !== null && n <= value;
        return (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={value === n}
            aria-label={starsLabel(n)}
            tabIndex={n === (value ?? 1) ? 0 : -1}
            onClick={() => onChange(value === n ? null : n)}
            className={`flex h-11 w-9 items-center justify-center text-2xl leading-none ${
              filled ? "text-forest" : "text-muted"
            }`}
          >
            {filled ? "★" : "☆"}
          </button>
        );
      })}
    </div>
  );
}
````

- [ ] **Step 4: `frontend/app/modal.tsx` (new file)**

````tsx file=frontend/app/modal.tsx
"use client";

import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";

// Only the last opened one answers the keyboard.
const openModals: HTMLElement[] = [];
const CONTROLS =
  "a[href], button:not(:disabled), input:not(:disabled), textarea:not(:disabled)";

export function Modal({
  label,
  role = "dialog",
  testId,
  panelClass,
  onClose,
  notice,
  children,
}: {
  label: string;
  role?: "dialog" | "alertdialog";
  testId?: string;
  panelClass: string;
  onClose: () => void;
  /** Shown outside the panel, but reachable by keyboard while this is open. */
  notice?: ReactNode;
  children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [opener] = useState(() => document.activeElement);

  const onKey = useEffectEvent((event: KeyboardEvent) => {
    const modal = root.current;
    if (!modal || openModals.at(-1) !== modal || event.defaultPrevented) return;
    if (event.key === "Escape" && !event.isComposing) {
      event.preventDefault();
      onClose();
    }
    if (event.key !== "Tab") return;
    const stops = [...modal.querySelectorAll<HTMLElement>(CONTROLS)].filter((el) => el.tabIndex >= 0);
    const active = document.activeElement;
    const edge = event.shiftKey ? stops[0] : stops.at(-1);
    const outside = !modal.contains(active);
    if (outside || active === edge || (event.shiftKey && active?.matches("[data-panel]"))) {
      event.preventDefault();
      (event.shiftKey ? stops.at(-1) : stops[0])?.focus();
    }
  });

  useEffect(() => {
    const modal = root.current;
    if (!modal) return;
    openModals.push(modal);
    if (!modal.contains(document.activeElement)) {
      modal.querySelector<HTMLElement>("[data-panel]")?.focus();
    }
    const listen = (event: KeyboardEvent) => onKey(event);
    document.addEventListener("keydown", listen);
    return () => {
      document.removeEventListener("keydown", listen);
      openModals.splice(openModals.indexOf(modal), 1);
      // The opener is gone when its card left the list or its visit was deleted.
      const back = opener?.isConnected
        ? opener
        : (openModals.at(-1)?.querySelector("[data-panel]") ??
          document.querySelector('[role="tab"][aria-selected="true"]'));
      if (back instanceof HTMLElement) back.focus();
    };
  }, [opener]);

  return (
    <div
      ref={root}
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-3 sm:p-4"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role={role}
        aria-modal="true"
        aria-label={label}
        data-testid={testId}
        data-panel
        tabIndex={-1}
        className={`max-h-[90dvh] w-full overflow-y-auto rounded-lg outline-none ${panelClass}`}
      >
        {children}
      </div>
      {notice}
    </div>
  );
}

/** A question over another modal; the safe answer has the focus. */
export function Question({
  about,
  text,
  keep,
  act,
  onKeep,
  onAct,
  busy = false,
  error,
}: {
  about?: string;
  text: string;
  keep: string;
  act: string;
  onKeep: () => void;
  onAct: () => void;
  busy?: boolean;
  error?: string | null;
}) {
  return (
    <Modal
      role="alertdialog"
      label={about ? `${about}. ${text}` : text}
      onClose={onKeep}
      panelClass="max-w-sm bg-surface p-4"
    >
      {about && <p className="text-sm font-semibold text-ink">{about}</p>}
      <p className="text-sm text-ink">{text}</p>
      {error && (
        <p role="alert" className="mt-2 text-sm text-warn">
          {error}
        </p>
      )}
      <div className="mt-4 flex flex-wrap justify-end gap-2 text-sm font-semibold">
        <button
          type="button"
          autoFocus
          onClick={onKeep}
          className="rounded-sm border border-hairline px-4 py-2 text-ink"
        >
          {keep}
        </button>
        <button
          type="button"
          aria-disabled={busy}
          onClick={() => {
            if (!busy) onAct();
          }}
          className="rounded-sm bg-warn px-4 py-2 text-surface aria-disabled:opacity-60"
        >
          {act}
        </button>
      </div>
    </Modal>
  );
}
````

## Task 3: the screens

- [ ] **Step 1: `frontend/app/rating-sheet.tsx` (replace the whole file)**

````tsx file=frontend/app/rating-sheet.tsx
"use client";

import { useEffect, useRef, useState } from "react";
import { GoogleAttribution } from "./google-attribution";
import { Modal, Question } from "./modal";
import { StarInput } from "./stars";
import {
  ASPECTS,
  localDay,
  UnknownPlace,
  VisitGone,
  type Visit,
  type VisitItem,
} from "./visits";

const MAX_LINES = 40;
const MAX_NAME = 200;
const MAX_NOTE = 2_000;

const PROBLEMS = {
  failed: "Could not save your visit.",
  unknown: "This place is not stored yet. Try again in a moment.",
  deleted: "This visit was deleted.",
};
type Problem = keyof typeof PROBLEMS;

function problemOf(error: unknown): Problem {
  if (error instanceof VisitGone) return "deleted";
  return error instanceof UnknownPlace ? "unknown" : "failed";
}

type Line = VisitItem & { key: number };

const KINDS = [
  { kind: "dish", title: "Dishes", add: "Add a dish" },
  { kind: "cocktail", title: "Cocktails", add: "Add a cocktail" },
] as const;

function startLines(visit: Visit, isNew: boolean): Line[] {
  const start: VisitItem[] = isNew ? [{ kind: "dish", name: "", stars: null }] : visit.items;
  return start.map((item, key) => ({ ...item, key }));
}

/** The visit to store: dishes first, text trimmed, empty lines dropped. */
function toVisit(draft: Visit, lines: Line[]): Visit {
  const items = KINDS.flatMap(({ kind }) => lines.filter((line) => line.kind === kind))
    .map(({ kind, name, stars }) => ({ kind, name: name.trim(), stars }))
    .filter((item) => item.name !== "" || item.stars !== null);
  return { ...draft, note: draft.note?.trim() || null, items };
}

export function RatingSheet({
  placeName,
  fromGoogle = false,
  visit,
  isNew,
  onSave,
  onClose,
}: {
  placeName: string;
  fromGoogle?: boolean;
  visit: Visit;
  isNew: boolean;
  /** Rejects when the visit was not saved; `signal` ends once the form closes. */
  onSave: (visit: Visit, signal: AbortSignal) => Promise<void>;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState(visit);
  const [lines, setLines] = useState(() => startLines(visit, isNew));
  const [untouched] = useState(() => JSON.stringify(toVisit(visit, startLines(visit, isNew))));
  const [state, setState] = useState<"idle" | "saving" | Problem>("idle");
  const [asking, setAsking] = useState(false);
  const stop = useRef<AbortController | null>(null);
  useEffect(() => () => stop.current?.abort(), []);

  const edited = toVisit(draft, lines);
  const changed = JSON.stringify(edited) !== untouched;
  const saving = state === "saving";
  const problem = state === "idle" || state === "saving" ? null : state;

  const hint =
    draft.visitedOn === ""
      ? "Enter the date of your visit."
      : draft.visitedOn > localDay() && draft.visitedOn !== visit.visitedOn
        ? "The date cannot be in the future."
        : edited.items.some((item) => item.name === "")
          ? "Give every line with stars a name."
          : null;

  function setLine(next: Line) {
    setLines((prev) => prev.map((line) => (line.key === next.key ? next : line)));
  }

  function addLine(kind: Line["kind"]) {
    setLines((prev) => [
      ...prev,
      { kind, name: "", stars: null, key: Math.max(-1, ...prev.map((line) => line.key)) + 1 },
    ]);
  }

  async function save() {
    if (saving) return;
    const controller = new AbortController();
    stop.current = controller;
    setState("saving");
    try {
      await onSave(edited, controller.signal);
    } catch (error) {
      if (!controller.signal.aborted) setState(problemOf(error));
    }
  }

  function close() {
    if (changed || saving) setAsking(true);
    else onClose();
  }

  const box = "rounded-lg border border-hairline bg-surface p-3";
  return (
    <Modal
      label={isNew ? `Rate ${placeName}` : `Edit your visit to ${placeName}`}
      onClose={close}
      panelClass="max-w-xl bg-paper p-3 sm:p-4"
    >
      <div className="mb-3 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-display text-xl font-semibold break-words text-ink">{placeName}</h2>
          {fromGoogle && <GoogleAttribution className="mt-1" />}
        </div>
        <button type="button" onClick={close} aria-label="Close" className="px-2 text-muted">
          ✕
        </button>
      </div>

      <fieldset disabled={saving} className="flex min-w-0 flex-col gap-3 disabled:opacity-70">
        <label className={`${box} flex items-center justify-between gap-3 text-sm font-semibold`}>
          Date
          <input
            type="date"
            value={draft.visitedOn}
            max={localDay()}
            onChange={(e) => setDraft((d) => ({ ...d, visitedOn: e.target.value }))}
            className="min-w-0 rounded-sm border border-hairline px-2 py-1.5 font-normal"
          />
        </label>

        <div className={box}>
          <h3 className="text-sm font-semibold">The place</h3>
          {ASPECTS.map(({ key, label }) => (
            <div
              key={key}
              className="flex items-center justify-between gap-2 border-b border-hairline py-1 text-sm last:border-0"
            >
              <span className="min-w-0">{label}</span>
              <StarInput
                label={label}
                value={draft[key]}
                onChange={(stars) => setDraft((d) => ({ ...d, [key]: stars }))}
              />
            </div>
          ))}
        </div>

        {KINDS.map(({ kind, title, add }) => (
          <div key={kind} className={box}>
            <h3 className="text-sm font-semibold">{title}</h3>
            {lines
              .filter((line) => line.kind === kind)
              .map((line, index) => (
                <div
                  key={line.key}
                  className="flex flex-wrap items-center justify-between gap-x-2 border-b border-hairline py-1.5"
                >
                  <input
                    aria-label={`Name of ${kind} ${index + 1}`}
                    placeholder="Name"
                    value={line.name}
                    maxLength={MAX_NAME}
                    onChange={(e) => setLine({ ...line, name: e.target.value })}
                    className="min-w-0 flex-[1_1_12rem] rounded-sm border border-hairline px-2 py-1.5 text-sm"
                  />
                  <StarInput
                    label={`Stars for ${line.name.trim() || `${kind} ${index + 1}`}`}
                    value={line.stars}
                    onChange={(stars) => setLine({ ...line, stars })}
                  />
                </div>
              ))}
            {lines.length < MAX_LINES ? (
              <button
                type="button"
                onClick={() => addLine(kind)}
                className="mt-1 py-1 text-sm text-ink underline"
              >
                {add}
              </button>
            ) : (
              <p className="mt-2 text-xs text-ink">{MAX_LINES} lines is the most a visit can have.</p>
            )}
          </div>
        ))}

        <label className={`${box} text-sm font-semibold`}>
          Note <span className="font-normal text-muted">(optional)</span>
          <textarea
            value={draft.note ?? ""}
            maxLength={MAX_NOTE}
            onChange={(e) => setDraft((d) => ({ ...d, note: e.target.value }))}
            className="mt-1 min-h-[3.5rem] w-full rounded-sm border border-hairline p-1.5 font-normal"
          />
        </label>
      </fieldset>

      <div className="mt-3 flex flex-wrap items-center justify-end gap-3 text-sm">
        {problem ? (
          <p role="alert" className="min-w-0 text-warn">
            {PROBLEMS[problem]}
          </p>
        ) : (
          hint && <p className="text-ink">{hint}</p>
        )}
        <button
          type="button"
          disabled={hint !== null || problem === "deleted"}
          aria-disabled={saving}
          onClick={() => void save()}
          className="flex-shrink-0 rounded-sm bg-ink px-4 py-2 font-semibold text-paper disabled:opacity-40 aria-disabled:opacity-60"
        >
          {saving ? "Saving…" : problem && problem !== "deleted" ? "Save again" : "Save visit"}
        </button>
      </div>

      {asking && (
        <Question
          text={
            saving
              ? "Still saving. Close anyway? Your visit may still be stored."
              : "Discard what you entered?"
          }
          keep={saving ? "Keep waiting" : "Keep editing"}
          act={saving ? "Close anyway" : "Discard"}
          onKeep={() => setAsking(false)}
          onAct={onClose}
        />
      )}
    </Modal>
  );
}
````

- [ ] **Step 2: `frontend/app/visit-history.tsx` (new file)**

````tsx file=frontend/app/visit-history.tsx
import { useEffect, useRef, useState } from "react";
import { LoadState } from "./board";
import type { LoadStatus } from "./bookmarks";
import { Question } from "./modal";
import { Stars } from "./stars";
import { ASPECTS, dayLabel, type Visit } from "./visits";

export type VisitActions = {
  onEdit: (visit: Visit) => void;
  onDelete: (visit: Visit, signal: AbortSignal) => Promise<void>;
  onRetry: () => void;
};

function Line({ name, stars }: { name: string; stars: number | null }) {
  return (
    <li className="flex items-baseline justify-between gap-3 py-1">
      <span className="min-w-0 break-words">{name}</span>
      {stars === null ? (
        <span className="flex-shrink-0">no stars</span>
      ) : (
        <Stars value={stars} />
      )}
    </li>
  );
}

/** The visit's day, with a number when the day has more than one visit. */
function visitName(visit: Visit, visits: Visit[]): string {
  const day = dayLabel(visit.visitedOn);
  const same = visits.filter((v) => v.visitedOn === visit.visitedOn);
  if (same.length < 2) return day;
  return `${day}, ${same.findIndex((v) => v.id === visit.id) + 1} of ${same.length}`;
}

function VisitEntry({
  name,
  visit,
  onEdit,
  onDelete,
}: {
  name: string;
  visit: Visit;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const aspects = ASPECTS.filter(({ key }) => visit[key] !== null);
  return (
    <li className="border-t border-hairline py-3 text-sm text-ink">
      <div className="flex items-center justify-between gap-3">
        <h4 className="font-semibold">{name}</h4>
        <div className="flex flex-shrink-0 gap-2 text-xs font-semibold">
          {[
            { text: "Edit", act: onEdit },
            { text: "Delete", act: onDelete },
          ].map(({ text, act }) => (
            <button
              key={text}
              type="button"
              aria-label={`${text} visit on ${name}`}
              onClick={act}
              className="rounded-sm border border-hairline px-3 py-1.5"
            >
              {text}
            </button>
          ))}
        </div>
      </div>
      <ul className="mt-1">
        {aspects.map(({ key, label }) => (
          <Line key={key} name={label} stars={visit[key]} />
        ))}
      </ul>
      {(["dish", "cocktail"] as const).map((kind) => {
        const items = visit.items.filter((item) => item.kind === kind);
        if (items.length === 0) return null;
        return (
          <div key={kind} className="mt-1">
            <h5 className="text-xs text-muted">{kind === "dish" ? "Dishes" : "Cocktails"}</h5>
            <ul>
              {items.map((item, index) => (
                <Line key={index} name={item.name} stars={item.stars} />
              ))}
            </ul>
          </div>
        );
      })}
      {visit.note && <p className="mt-1 break-words whitespace-pre-line italic">{visit.note}</p>}
    </li>
  );
}

export function VisitHistory({
  visits,
  status,
  onRate,
  onEdit,
  onDelete,
  onRetry,
}: { visits: Visit[]; status: LoadStatus; onRate: () => void } & VisitActions) {
  const [asked, setAsked] = useState<Visit | null>(null);
  const [state, setState] = useState<"idle" | "busy" | "failed">("idle");
  const stop = useRef<AbortController | null>(null);
  useEffect(() => () => stop.current?.abort(), []);

  function ask(visit: Visit | null) {
    stop.current?.abort();
    setState("idle");
    setAsked(visit);
  }

  async function remove(visit: Visit) {
    const controller = new AbortController();
    stop.current = controller;
    setState("busy");
    try {
      await onDelete(visit, controller.signal);
      if (!controller.signal.aborted) setAsked(null);
    } catch {
      if (!controller.signal.aborted) setState("failed");
    }
  }

  return (
    <section className="min-w-0 rounded-lg border border-hairline p-4 md:col-span-2">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
        <h3 className="text-xs text-muted">Your visits</h3>
        <button
          type="button"
          onClick={onRate}
          className="rounded-sm bg-ink px-4 py-2 text-sm font-semibold text-paper"
        >
          {visits.length > 0 ? "Rate another visit" : "Rate a visit"}
        </button>
      </div>
      {status !== "loaded" ? (
        <LoadState status={status} what="visits" onRetry={onRetry} />
      ) : visits.length === 0 ? (
        <p className="text-sm text-muted">No visits yet.</p>
      ) : (
        <ul>
          {visits.map((visit) => (
            <VisitEntry
              key={visit.id}
              name={visitName(visit, visits)}
              visit={visit}
              onEdit={() => onEdit(visit)}
              onDelete={() => ask(visit)}
            />
          ))}
        </ul>
      )}
      {asked && (
        <Question
          about={visitName(asked, visits)}
          text="Delete this visit? This cannot be undone."
          keep="Cancel"
          act={state === "busy" ? "Deleting…" : "Delete"}
          busy={state === "busy"}
          error={state === "failed" ? "Could not delete your visit. Try again." : null}
          onKeep={() => ask(null)}
          onAct={() => void remove(asked)}
        />
      )}
    </section>
  );
}
````

- [ ] **Step 3: `frontend/app/detail-overlay.tsx`**

````diff
diff --git a/frontend/app/detail-overlay.tsx b/frontend/app/detail-overlay.tsx
--- a/frontend/app/detail-overlay.tsx
+++ b/frontend/app/detail-overlay.tsx
@@ -1,9 +1,14 @@
+import type { ReactNode } from "react";
 import type { PlaceResult } from "./types";
+import type { LoadStatus } from "./bookmarks";
 import { SaveButton } from "./card";
 import { HygieneBadge } from "./hygiene-badge";
+import { Modal } from "./modal";
 import { RouteMap } from "./route-map";
 import { GoogleAttribution } from "./google-attribution";
 import { SavedRefresh, type RefreshState } from "./saved-refresh";
+import { VisitHistory, type VisitActions } from "./visit-history";
+import type { Visit } from "./visits";
 
 export function DetailOverlay({
   place,
@@ -13,6 +18,10 @@ export function DetailOverlay({
   onToggleSave,
   refreshState = "idle",
   onRefresh,
+  visits = [],
+  visitsStatus = "loading",
+  visitActions,
+  notice,
 }: {
   place: PlaceResult;
   onClose: () => void;
@@ -21,131 +30,131 @@ export function DetailOverlay({
   onToggleSave?: (place: PlaceResult) => void;
   refreshState?: RefreshState;
   onRefresh?: (place: PlaceResult) => void;
+  visits?: Visit[];
+  visitsStatus?: LoadStatus;
+  visitActions?: VisitActions;
+  notice?: ReactNode;
 }) {
   return (
-    <div
-      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-3 sm:p-4"
-      onClick={onClose}
+    <Modal
+      label={place.name}
+      testId="detail-overlay"
+      panelClass="max-w-3xl bg-surface p-4 sm:p-6"
+      onClose={onClose}
+      notice={notice}
     >
-      <div
-        data-testid="detail-overlay"
-        className="max-h-[90dvh] w-full max-w-3xl overflow-y-auto rounded-lg bg-surface p-4 sm:p-6"
-        onClick={(e) => e.stopPropagation()}
-      >
-        <div className="mb-4 flex items-start justify-between gap-3">
-          <div className="min-w-0">
-            <h2 className="font-display text-2xl font-semibold break-words text-ink">{place.name}</h2>
-            <p className="text-sm text-muted">
-              {[place.type, place.neighbourhood, place.priceTier].filter(Boolean).join(" · ")}
-            </p>
-          </div>
-          <div className="flex flex-shrink-0 items-center gap-3">
-            {onToggleSave && (
-              <SaveButton
-                place={place}
-                saved={saved}
-                onToggleSave={onToggleSave}
-                className="rounded-sm border border-hairline px-2 py-1 text-sm font-semibold"
-              />
-            )}
-            <button type="button" onClick={onClose} aria-label="Close" className="text-muted">
-              ✕
-            </button>
-          </div>
+      <div className="mb-4 flex items-start justify-between gap-3">
+        <div className="min-w-0">
+          <h2 className="font-display text-2xl font-semibold break-words text-ink">{place.name}</h2>
+          <p className="text-sm text-muted">
+            {[place.type, place.neighbourhood, place.priceTier].filter(Boolean).join(" · ")}
+          </p>
+        </div>
+        <div className="flex flex-shrink-0 items-center gap-3">
+          {onToggleSave && (
+            <SaveButton
+              place={place}
+              saved={saved}
+              onToggleSave={onToggleSave}
+              className="rounded-sm border border-hairline px-2 py-1 text-sm font-semibold"
+            />
+          )}
+          <button type="button" onClick={onClose} aria-label="Close" className="text-muted">
+            ✕
+          </button>
         </div>
+      </div>
 
-        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
+      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
+        <section className="min-w-0 rounded-lg border border-hairline p-4">
+          <div className="text-xs text-muted">Overview</div>
+          {place.overview.rating !== null && (
+            <div className="mt-1">
+              <span className="font-display text-ink italic">
+                {place.overview.rating.toFixed(1)}
+              </span>
+              {place.overview.reviewCount !== null && (
+                <span className="ml-2 text-muted">{place.overview.reviewCount} reviews</span>
+              )}
+            </div>
+          )}
+          <p className="mt-2 text-ink">{place.overview.address}</p>
+          {place.overview.openStatus && <p className="text-good">{place.overview.openStatus}</p>}
+          {place.source === "google" && <GoogleAttribution className="mt-2" />}
+          {place.hygieneRating !== undefined && (
+            <div className="mt-3">
+              <HygieneBadge rating={place.hygieneRating} size="lg" />
+            </div>
+          )}
+          {place.overview.reviewQuotes.length > 0 && (
+            <ul className="mt-3 space-y-1 border-t border-hairline pt-2 text-xs text-muted italic">
+              {place.overview.reviewQuotes.map((q) => (
+                <li key={q.text} className={q.sentiment === "negative" ? "text-warn" : undefined}>
+                  &quot;{q.text}&quot;
+                </li>
+              ))}
+            </ul>
+          )}
+          {(saved || visits.length > 0) && onRefresh && (
+            <SavedRefresh place={place} state={refreshState} onRefresh={onRefresh} />
+          )}
+        </section>
+
+        {place.menu && (
           <section className="min-w-0 rounded-lg border border-hairline p-4">
-            <div className="text-xs text-muted">Overview</div>
-            {place.overview.rating !== null && (
-              <div className="mt-1">
-                <span className="font-display text-ink italic">
-                  {place.overview.rating.toFixed(1)}
-                </span>
-                {place.overview.reviewCount !== null && (
-                  <span className="ml-2 text-muted">{place.overview.reviewCount} reviews</span>
-                )}
-              </div>
-            )}
-            <p className="mt-2 text-ink">{place.overview.address}</p>
-            {place.overview.openStatus && <p className="text-good">{place.overview.openStatus}</p>}
-            {place.source === "google" && <GoogleAttribution className="mt-2" />}
-            {place.hygieneRating !== undefined && (
-              <div className="mt-3">
-                <HygieneBadge rating={place.hygieneRating} size="lg" />
-              </div>
-            )}
-            {place.overview.reviewQuotes.length > 0 && (
-              <ul className="mt-3 space-y-1 border-t border-hairline pt-2 text-xs text-muted italic">
-                {place.overview.reviewQuotes.map((q) => (
-                  <li key={q.text} className={q.sentiment === "negative" ? "text-warn" : undefined}>
-                    &quot;{q.text}&quot;
-                  </li>
-                ))}
-              </ul>
-            )}
-            {saved && onRefresh && (
-              <SavedRefresh place={place} state={refreshState} onRefresh={onRefresh} />
-            )}
+            <div className="text-xs text-muted">Menu</div>
+            <ul className="mt-2 divide-y divide-hairline text-sm">
+              {place.menu.items.map((item) => (
+                <li key={item.name} className="flex justify-between gap-2 py-1">
+                  <span className="min-w-0 break-words">
+                    {item.name}
+                    {item.matchesTaste && <span className="ml-1 text-xs text-forest">✓</span>}
+                  </span>
+                  {item.price && <span className="flex-shrink-0 text-muted">{item.price}</span>}
+                </li>
+              ))}
+            </ul>
           </section>
+        )}
 
-          {place.menu && (
-            <section className="min-w-0 rounded-lg border border-hairline p-4">
-              <div className="text-xs text-muted">Menu</div>
-              <ul className="mt-2 divide-y divide-hairline text-sm">
-                {place.menu.items.map((item) => (
-                  <li key={item.name} className="flex justify-between gap-2 py-1">
-                    <span className="min-w-0 break-words">
-                      {item.name}
-                      {item.matchesTaste && <span className="ml-1 text-xs text-forest">✓</span>}
-                    </span>
-                    {item.price && <span className="flex-shrink-0 text-muted">{item.price}</span>}
-                  </li>
+        {place.tasteFit && (
+          <section className="min-w-0 rounded-lg border border-hairline p-4">
+            <div className="text-xs text-muted">Taste fit</div>
+            <div className="mt-1 font-display text-3xl text-forest">
+              {place.tasteFit.score.toFixed(1)}
+              <span className="text-base font-normal text-muted">/10</span>
+            </div>
+            {place.whyThis && <p className="mt-1 text-sm text-ink italic">{place.whyThis}</p>}
+            <p className="mt-2 text-sm text-ink">{place.tasteFit.reasoning}</p>
+            {place.tasteFit.misses.length > 0 && (
+              <ul className="mt-2 space-y-1 text-xs text-warn">
+                {place.tasteFit.misses.map((m) => (
+                  <li key={m}>⚠ {m}</li>
                 ))}
               </ul>
-            </section>
-          )}
-
-          {place.tasteFit && (
-            <section className="min-w-0 rounded-lg border border-hairline p-4">
-              <div className="text-xs text-muted">Taste fit</div>
-              <div className="mt-1 font-display text-3xl text-forest">
-                {place.tasteFit.score.toFixed(1)}
-                <span className="text-base font-normal text-muted">/10</span>
-              </div>
-              {place.whyThis && <p className="mt-1 text-sm text-ink italic">{place.whyThis}</p>}
-              <p className="mt-2 text-sm text-ink">{place.tasteFit.reasoning}</p>
-              {place.tasteFit.misses.length > 0 && (
-                <ul className="mt-2 space-y-1 text-xs text-warn">
-                  {place.tasteFit.misses.map((m) => (
-                    <li key={m}>⚠ {m}</li>
-                  ))}
-                </ul>
-              )}
-            </section>
-          )}
-        </div>
+            )}
+          </section>
+        )}
 
-        {place.journey && (
-          <div className="mt-4 rounded-lg border border-hairline p-3">
-            <div className="mb-1 flex items-baseline justify-between text-xs text-muted">
-              <span>Route from Canary Wharf</span>
-              <span className="font-display text-xl text-ink">{place.journey.totalMinutes} min</span>
-            </div>
-            <RouteMap journey={place.journey} from="Canary Wharf" to={place.name} />
-          </div>
+        {visitActions && place.source === "google" && (
+          <VisitHistory
+              visits={visits}
+              status={visitsStatus}
+              onRate={onRate}
+              {...visitActions}
+            />
         )}
+      </div>
 
-        <div className="mt-4 flex justify-end">
-          <button
-            type="button"
-            onClick={onRate}
-            className="rounded-sm bg-ink px-4 py-2 text-sm font-semibold text-paper"
-          >
-            Rate this visit
-          </button>
+      {place.journey && (
+        <div className="mt-4 rounded-lg border border-hairline p-3">
+          <div className="mb-1 flex items-baseline justify-between text-xs text-muted">
+            <span>Route from Canary Wharf</span>
+            <span className="font-display text-xl text-ink">{place.journey.totalMinutes} min</span>
+          </div>
+          <RouteMap journey={place.journey} from="Canary Wharf" to={place.name} />
         </div>
-      </div>
-    </div>
+      )}
+    </Modal>
   );
 }
````

- [ ] **Step 4: `frontend/app/card.tsx`**

````diff
diff --git a/frontend/app/card.tsx b/frontend/app/card.tsx
--- a/frontend/app/card.tsx
+++ b/frontend/app/card.tsx
@@ -2,6 +2,8 @@ import type { PlaceResult } from "./types";
 import { HygieneBadge } from "./hygiene-badge";
 import { photoStyle, ratingBadge, routeSummary } from "./place-view";
 import { GoogleAttribution } from "./google-attribution";
+import { Stars } from "./stars";
+import { dayLabel, type Visit } from "./visits";
 
 function Shimmer({ width }: { width: string }) {
   return (
@@ -42,6 +44,24 @@ export function SaveButton({
   );
 }
 
+/** The restaurant stars of the latest visit that has them; `visits` is newest first. */
+function YouLine({ visits }: { visits: Visit[] }) {
+  const stars = visits.find((visit) => visit.restaurant !== null)?.restaurant ?? null;
+  const count = visits.length === 1 ? "1 visit" : `${visits.length} visits`;
+  return (
+    <p
+      data-testid="you-line"
+      className="flex flex-wrap items-baseline gap-x-2 px-3 pb-2 text-[13px] text-ink"
+    >
+      <span className="font-bold text-forest">You</span>
+      {stars === null ? <span>no stars yet</span> : <Stars value={stars} />}
+      <span>
+        {count}, last {dayLabel(visits[0].visitedOn)}
+      </span>
+    </p>
+  );
+}
+
 export function Card({
   place,
   selected,
@@ -49,6 +69,8 @@ export function Card({
   onOpen,
   saved = false,
   onToggleSave,
+  visits = [],
+  onRate,
 }: {
   place: PlaceResult;
   selected: boolean;
@@ -56,7 +78,10 @@ export function Card({
   onOpen: (id: string) => void;
   saved?: boolean;
   onToggleSave?: (place: PlaceResult) => void;
+  visits?: Visit[];
+  onRate?: (place: PlaceResult) => void;
 }) {
+  const rateText = visits.length > 0 ? "Rate another visit" : "Rate a visit";
   const stars = ratingBadge(place.overview);
   const route = routeSummary(place.journey);
 
@@ -87,7 +112,7 @@ export function Card({
         <span className="flex flex-wrap items-center gap-1.5 text-xs">
           {stars && (
             <span className="rounded-sm bg-star-bg px-1.5 py-0.5 font-semibold text-star-fg">
-              {stars}
+              Google <span>{stars}</span>
             </span>
           )}
           <HygieneBadge rating={place.hygieneRating} />
@@ -124,6 +149,17 @@ export function Card({
       {place.source === "google" && (
         <GoogleAttribution credit={place.photoCredit} className="px-3 pb-2" />
       )}
+      {visits.length > 0 && <YouLine visits={visits} />}
+      {onRate && place.source === "google" && (
+        <button
+          type="button"
+          aria-label={`${rateText} to ${place.name}`}
+          onClick={() => onRate(place)}
+          className="relative z-10 mx-3 mb-3 self-start rounded-sm border border-hairline bg-surface px-3 py-1.5 text-[13px] font-semibold text-ink"
+        >
+          {rateText}
+        </button>
+      )}
       {onToggleSave && (
         <SaveButton
           place={place}
````

- [ ] **Step 5: `frontend/app/board.tsx`**

````diff
diff --git a/frontend/app/board.tsx b/frontend/app/board.tsx
--- a/frontend/app/board.tsx
+++ b/frontend/app/board.tsx
@@ -1,21 +1,20 @@
 import type { PlaceResult } from "./types";
+import type { LoadStatus } from "./bookmarks";
 import { Card } from "./card";
+import type { Visit } from "./visits";
 
-export type BoardTab = "results" | "saved";
-export type SavedStatus = "loading" | "waking" | "failed" | "loaded";
+export type BoardTab = "results" | "saved" | "been";
 
-const TAB_IDS: Record<BoardTab, string> = {
-  results: "board-tab-results",
-  saved: "board-tab-saved",
-};
+const TABS: BoardTab[] = ["results", "saved", "been"];
+const tabId = (tab: BoardTab) => `board-tab-${tab}`;
 const PANEL_ID = "board-panel";
 
 function nextTab(current: BoardTab, key: string): BoardTab | null {
-  if (key === "Home") return "results";
-  if (key === "End") return "saved";
-  if (key === "ArrowRight" || key === "ArrowLeft")
-    return current === "results" ? "saved" : "results";
-  return null;
+  if (key === "Home") return TABS[0];
+  if (key === "End") return TABS[TABS.length - 1];
+  const step = { ArrowRight: 1, ArrowLeft: -1 }[key];
+  if (!step) return null;
+  return TABS[(TABS.indexOf(current) + step + TABS.length) % TABS.length];
 }
 
 function tabClass(active: boolean): string {
@@ -24,14 +23,48 @@ function tabClass(active: boolean): string {
   }`;
 }
 
+export function LoadState({
+  status,
+  what,
+  onRetry,
+}: {
+  status: Exclude<LoadStatus, "loaded">;
+  what: "saved places" | "visits";
+  onRetry: () => void;
+}) {
+  if (status !== "failed") {
+    return (
+      <p role="status" className="text-sm text-muted">
+        {status === "loading" ? `Loading your ${what}…` : `Waking up your ${what}…`}
+      </p>
+    );
+  }
+  return (
+    <div className="flex flex-col items-start gap-2 text-sm text-ink">
+      <p>Could not load your {what}.</p>
+      <button
+        type="button"
+        onClick={onRetry}
+        className="rounded-sm border border-hairline px-3 py-1 font-semibold"
+      >
+        Try again
+      </button>
+    </div>
+  );
+}
+
 export function Board({
   places,
   savedPlaces,
   savedStatus,
+  visits,
+  beenPlaces = [],
+  beenStatus = "loading",
   onRetry,
   tab,
   onTab,
   onToggleSave,
+  onRate,
   selectedIds,
   onToggleSelect,
   onOpen,
@@ -39,85 +72,77 @@ export function Board({
 }: {
   places: PlaceResult[] | null;
   savedPlaces: PlaceResult[];
-  savedStatus: SavedStatus;
+  savedStatus: LoadStatus;
+  /** Per place, newest first; undefined until loaded. */
+  visits?: Map<string, Visit[]>;
+  beenPlaces?: PlaceResult[];
+  beenStatus?: LoadStatus;
+  /** Loads the list of the open tab again. */
   onRetry: () => void;
   tab: BoardTab;
   onTab: (tab: BoardTab) => void;
   onToggleSave: (place: PlaceResult) => void;
+  onRate?: (place: PlaceResult) => void;
   selectedIds: string[];
   onToggleSelect: (id: string) => void;
   onOpen: (id: string) => void;
   onCompare: () => void;
 }) {
   const savedIds = new Set(savedPlaces.map((p) => p.id));
-  const shown = tab === "results" ? (places ?? []) : savedPlaces;
+  const shown = { results: places ?? [], saved: savedPlaces, been: beenPlaces }[tab];
+  const status = { results: "loaded" as const, saved: savedStatus, been: beenStatus }[tab];
+  const names = {
+    results: "Results",
+    saved: savedStatus === "loaded" ? `Want to try (${savedPlaces.length})` : "Want to try",
+    been: visits ? `Been (${visits.size})` : "Been",
+  };
+  const empty = {
+    results:
+      places === null
+        ? "Search for a place above. Tap Save to keep it on Want to try."
+        : "No places found. Try another search.",
+    saved: "Nothing saved yet. Tap Save on a place to keep it here.",
+    been: "No visits yet. Rate a place after you have been there.",
+  }[tab];
   return (
     <div className="relative min-w-0 flex-1 overflow-y-auto bg-paper p-4 pb-24">
       <div
         role="tablist"
         aria-label="Board"
-        className="mb-3 flex gap-2"
+        className="mb-3 flex flex-wrap gap-2"
         onKeyDown={(event) => {
           const next = nextTab(tab, event.key);
           if (!next) return;
           event.preventDefault();
           onTab(next);
-          document.getElementById(TAB_IDS[next])?.focus();
+          document.getElementById(tabId(next))?.focus();
         }}
       >
-        <button
-          type="button"
-          role="tab"
-          id={TAB_IDS.results}
-          aria-selected={tab === "results"}
-          aria-controls={PANEL_ID}
-          tabIndex={tab === "results" ? 0 : -1}
-          onClick={() => onTab("results")}
-          className={tabClass(tab === "results")}
-        >
-          Results
-        </button>
-        <button
-          type="button"
-          role="tab"
-          id={TAB_IDS.saved}
-          aria-selected={tab === "saved"}
-          aria-controls={PANEL_ID}
-          tabIndex={tab === "saved" ? 0 : -1}
-          onClick={() => onTab("saved")}
-          className={tabClass(tab === "saved")}
-        >
-          {savedStatus === "loaded"
-            ? `Want to try (${savedPlaces.length})`
-            : "Want to try"}
-        </button>
+        {TABS.map((name) => (
+          <button
+            key={name}
+            type="button"
+            role="tab"
+            id={tabId(name)}
+            aria-selected={tab === name}
+            aria-controls={PANEL_ID}
+            tabIndex={tab === name ? 0 : -1}
+            onClick={() => onTab(name)}
+            className={tabClass(tab === name)}
+          >
+            {names[name]}
+          </button>
+        ))}
       </div>
-      <div role="tabpanel" id={PANEL_ID} aria-labelledby={TAB_IDS[tab]}>
-        {tab === "saved" && (savedStatus === "loading" || savedStatus === "waking") ? (
-          <p role="status" className="text-sm text-muted">
-            {savedStatus === "loading"
-              ? "Loading your saved places…"
-              : "Waking up your saved places…"}
-          </p>
-        ) : tab === "saved" && savedStatus === "failed" ? (
-          <div className="flex flex-col items-start gap-2 text-sm text-ink">
-            <p>Could not load your saved places.</p>
-            <button
-              type="button"
-              onClick={onRetry}
-              className="rounded-sm border border-hairline px-3 py-1 font-semibold"
-            >
-              Try again
-            </button>
-          </div>
+      <div role="tabpanel" id={PANEL_ID} aria-labelledby={tabId(tab)}>
+        {status !== "loaded" ? (
+          <LoadState
+            status={status}
+            what={tab === "been" ? "visits" : "saved places"}
+            onRetry={onRetry}
+          />
         ) : shown.length === 0 ? (
-          <p className="text-sm text-muted">
-            {tab === "saved"
-              ? "Nothing saved yet. Tap Save on a place to keep it here."
-              : places === null
-                ? "Search for a place above. Tap Save to keep it on Want to try."
-                : "No places found. Try another search."}
-          </p>
+          <p className="text-sm text-muted">{empty}</p>
         ) : (
           <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
             {shown.map((place) => (
@@ -129,6 +154,8 @@ export function Board({
                 onOpen={onOpen}
                 saved={savedIds.has(place.id)}
                 onToggleSave={onToggleSave}
+                visits={visits?.get(place.id)}
+                onRate={onRate}
               />
             ))}
           </div>
````

- [ ] **Step 6: `frontend/app/page.tsx`**

````diff
diff --git a/frontend/app/page.tsx b/frontend/app/page.tsx
--- a/frontend/app/page.tsx
+++ b/frontend/app/page.tsx
@@ -2,13 +2,14 @@
 
 import { useEffect, useRef, useState } from "react";
 import type { PlaceResult } from "./types";
-import { Board, type BoardTab, type SavedStatus } from "./board";
+import { Board, type BoardTab } from "./board";
 import {
   applyToggle,
   loadBookmarks,
   mergeTaps,
   refreshBookmark,
   setBookmark,
+  type LoadStatus,
   type Tap,
 } from "./bookmarks";
 import { ChatPanel } from "./chat-panel";
@@ -17,15 +18,18 @@ import { ComparePanel } from "./compare-panel";
 import { RatingSheet } from "./rating-sheet";
 import { SearchBar } from "./search-bar";
 import type { RefreshState } from "./saved-refresh";
-import { visitDraftFor } from "./fixtures/visit-drafts";
+import { newVisit, useVisits, type Visit } from "./visits";
 
 export default function Page() {
   const [results, setResults] = useState<PlaceResult[] | null>(null);
   const [selectedIds, setSelectedIds] = useState<string[]>([]);
   const [openId, setOpenId] = useState<string | null>(null);
   const [comparing, setComparing] = useState(false);
-  // The rating sheet is a demo until visits are stored (phase 3): Save closes it.
-  const [rating, setRating] = useState<{ placeId: string; today: string } | null>(null);
+  const [rating, setRating] = useState<{
+    place: PlaceResult;
+    visit: Visit;
+    isNew: boolean;
+  } | null>(null);
 
   const [saved, setSaved] = useState<PlaceResult[]>([]);
   const [pickedTab, setPickedTab] = useState<BoardTab | null>(null);
@@ -33,12 +37,14 @@ export default function Page() {
   // Held here so that closing the detail view cannot start a second paid call.
   const [refreshes, setRefreshes] = useState<Record<string, RefreshState>>({});
 
-  const [savedStatus, setSavedStatus] = useState<SavedStatus>("loading");
+  const [savedStatus, setSavedStatus] = useState<LoadStatus>("loading");
   const tab = pickedTab ?? (savedStatus === "loaded" && saved.length === 0 ? "results" : "saved");
   const [loadRound, setLoadRound] = useState(0);
   // Taps made before the list arrived, applied on top of it when it does.
   const taps = useRef(new Map<string, Tap>());
   const pending = useRef(new Set<string>());
+  // The place whose new visit just took it off Want to try.
+  const [moved, setMoved] = useState<PlaceResult | null>(null);
 
   useEffect(() => {
     const controller = new AbortController();
@@ -58,16 +64,22 @@ export default function Page() {
     return () => controller.abort();
   }, [loadRound]);
 
+  const visits = useVisits();
+
   function retryLoadSaved() {
     setSavedStatus("loading");
     setLoadRound((round) => round + 1);
   }
 
-  async function toggleSave(place: PlaceResult) {
+  function toggleSave(place: PlaceResult) {
+    return setWanted(place, !saved.some((p) => p.id === place.id));
+  }
+
+  async function setWanted(place: PlaceResult, save: boolean) {
     if (pending.current.has(place.id)) return;
     setPickedTab(tab);
+    setMoved(null);
     const index = saved.findIndex((p) => p.id === place.id);
-    const save = index === -1;
     pending.current.add(place.id);
     if (savedStatus !== "loaded") taps.current.set(place.id, { place, save });
     setSaveFailed(false);
@@ -83,6 +95,31 @@ export default function Page() {
     }
   }
 
+  async function saveVisit(visit: Visit, signal: AbortSignal) {
+    if (!rating) return;
+    const { place, isNew } = rating;
+    const listed = savedStatus === "loaded" && saved.some((p) => p.id === place.id);
+    setPickedTab(tab);
+    await visits.save(place, visit, isNew, signal);
+    if (isNew) {
+      // The api took the place off the list; a list still loading may be older than that.
+      taps.current.set(place.id, { place, save: false });
+      setSaved((prev) => applyToggle(prev, place, false));
+      if (listed) setMoved(place);
+    }
+    setRating((open) => (open === rating ? null : open));
+  }
+
+  function rate(place: PlaceResult) {
+    setMoved(null);
+    setRating({ place, visit: newVisit(place.id), isNew: true });
+  }
+
+  function pickTab(next: BoardTab) {
+    setPickedTab(next);
+    if (next === "been") visits.openBeen();
+  }
+
   async function refreshSaved(place: PlaceResult) {
     const mark = (state: RefreshState) => setRefreshes((prev) => ({ ...prev, [place.id]: state }));
     mark("refreshing");
@@ -98,6 +135,7 @@ export default function Page() {
         );
       setSaved(swap);
       setResults((prev) => prev && swap(prev));
+      visits.updateCards(swap);
       mark("idle");
     } catch {
       mark("failed");
@@ -117,6 +155,7 @@ export default function Page() {
     setSelectedIds([]);
     setOpenId(null);
     setComparing(false);
+    setMoved(null);
   }
 
   function toggleSelect(id: string) {
@@ -125,11 +164,43 @@ export default function Page() {
     );
   }
 
-  const known = [...(results ?? []), ...saved.filter((s) => !results?.some((p) => p.id === s.id))];
+  const known = [...(results ?? []), ...saved, ...visits.cards].filter(
+    (place, index, all) => all.findIndex((p) => p.id === place.id) === index,
+  );
   const openPlace = known.find((p) => p.id === openId) ?? null;
-  const ratingPlace = known.find((p) => p.id === rating?.placeId) ?? null;
   const comparedPlaces = known.filter((p) => selectedIds.includes(p.id));
 
+  const notice = (
+    <>
+      {saveFailed && (
+        <p
+          role="alert"
+          data-testid="save-error"
+          className="fixed bottom-3 left-3 z-40 rounded-sm bg-surface px-3 py-2 text-sm text-ink shadow"
+        >
+          Could not update Want to try. Try again.
+        </p>
+      )}
+      {moved && (
+        <div className="fixed bottom-20 left-1/2 z-40 flex w-max max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-4 rounded-md bg-ink px-4 py-2.5 text-sm text-paper shadow">
+          <p role="status" className="min-w-0 break-words">
+            {moved.name} moved from Want to try to Been.
+          </p>
+          <button
+            type="button"
+            onClick={() => void setWanted(moved, true)}
+            className="flex-shrink-0 font-semibold underline"
+          >
+            Keep it there
+          </button>
+          <button type="button" aria-label="Dismiss" onClick={() => setMoved(null)}>
+            ✕
+          </button>
+        </div>
+      )}
+    </>
+  );
+
   return (
     <div className="flex h-dvh flex-col">
       <header className="flex flex-wrap items-center gap-3 border-b border-hairline px-4 py-3">
@@ -148,10 +219,14 @@ export default function Page() {
           places={results}
           savedPlaces={saved}
           savedStatus={savedStatus}
-          onRetry={retryLoadSaved}
+          visits={visits.byPlace}
+          beenPlaces={visits.beenPlaces}
+          beenStatus={visits.beenStatus}
+          onRetry={tab === "been" ? visits.retry : retryLoadSaved}
           tab={tab}
-          onTab={setPickedTab}
+          onTab={pickTab}
           onToggleSave={toggleSave}
+          onRate={rate}
           selectedIds={selectedIds}
           onToggleSelect={toggleSelect}
           onOpen={setOpenId}
@@ -159,15 +234,7 @@ export default function Page() {
         />
         <ChatPanel onPlaceFound={addPlace} />
       </div>
-      {saveFailed && (
-        <p
-          role="alert"
-          data-testid="save-error"
-          className="fixed bottom-3 left-3 z-40 rounded-sm bg-surface px-3 py-2 text-sm text-ink shadow"
-        >
-          Could not update Want to try. Try again.
-        </p>
-      )}
+      {!openPlace && notice}
       {openPlace && (
         <DetailOverlay
           place={openPlace}
@@ -176,17 +243,25 @@ export default function Page() {
           onToggleSave={toggleSave}
           refreshState={refreshes[openPlace.id]}
           onRefresh={refreshSaved}
-          onRate={() =>
-            setRating({ placeId: openPlace.id, today: new Date().toISOString().slice(0, 10) })
-          }
+          onRate={() => rate(openPlace)}
+          visits={visits.byPlace?.get(openPlace.id)}
+          visitsStatus={visits.status}
+          visitActions={{
+            onEdit: (visit) => setRating({ place: openPlace, visit, isNew: false }),
+            onDelete: visits.remove,
+            onRetry: visits.retry,
+          }}
+          notice={notice}
         />
       )}
-      {ratingPlace && rating && (
+      {rating && (
         <RatingSheet
-          placeName={ratingPlace.name}
-          fromGoogle={ratingPlace.source === "google"}
-          initial={visitDraftFor(ratingPlace, rating.today)}
-          onSave={() => setRating(null)}
+          key={rating.visit.id}
+          placeName={rating.place.name}
+          fromGoogle={rating.place.source === "google"}
+          visit={rating.visit}
+          isNew={rating.isNew}
+          onSave={saveVisit}
           onClose={() => setRating(null)}
         />
       )}
````

- [ ] **Step 7: remove what the spec says goes away**

```bash
git rm frontend/app/score-bar.tsx frontend/app/score-bar.test.tsx frontend/app/fixtures/visit-drafts.ts
```

- [ ] **Step 8: `frontend/app/types.ts`**

````diff
diff --git a/frontend/app/types.ts b/frontend/app/types.ts
--- a/frontend/app/types.ts
+++ b/frontend/app/types.ts
@@ -56,11 +56,6 @@ export type PlaceResult = {
   };
 
   journey?: Journey;
-
-  alreadyRated?: {
-    avgRating: number;
-    notes: string;
-  };
 };
 
 export type Journey = {
````

- [ ] **Step 9: `frontend/app/fixtures/places.ts`**

````diff
diff --git a/frontend/app/fixtures/places.ts b/frontend/app/fixtures/places.ts
--- a/frontend/app/fixtures/places.ts
+++ b/frontend/app/fixtures/places.ts
@@ -191,10 +191,6 @@ export const PLACES: FullPlace[] = [
         },
       ],
     },
-    alreadyRated: {
-      avgRating: 6.8,
-      notes: "Visited Mar 2026 — excellent pasta, deducted for noise and the no-bookings queue.",
-    },
   },
   {
     id: "dishoom-canary-wharf",
````

- [ ] **Step 10: `frontend/app/fixtures/places.test.ts`**

````diff
diff --git a/frontend/app/fixtures/places.test.ts b/frontend/app/fixtures/places.test.ts
--- a/frontend/app/fixtures/places.test.ts
+++ b/frontend/app/fixtures/places.test.ts
@@ -20,6 +20,5 @@ describe("PLACES fixtures", () => {
     expect(PLACES.some((p) => p.overview.reviewQuotes.length === 0)).toBe(true);
     expect(PLACES.some((p) => p.journey.legs.length === 1)).toBe(true);
     expect(PLACES.some((p) => p.tasteFit.misses.length > 0)).toBe(true);
-    expect(PLACES.some((p) => p.alreadyRated !== undefined)).toBe(true);
   });
 });
````

- [ ] **Step 11: run, expect green**

```bash
cd frontend && npm test && npm run lint && npx tsc --noEmit
```

Expected: `Test Files  30 passed (30)`, `Tests  293 passed (293)`; lint and `tsc` print no finding. On a busy machine vitest can report worker or 5 s timeouts in unrelated files: run it again alone before looking for a cause.

- [ ] **Step 12: browser tests**

```bash
cd frontend && npm run build && npm run e2e
```

Expected: `17 passed`.

- [ ] **Step 13: commit**

```bash
git add frontend
git commit -m "RR-98: rate visits with stars, Been tab, visit history"
```

## Task 4: docs

The diff of `docs/development.md` is made on top of PR 1's text and does not apply without it.

- [ ] **Step 1: `README.md`**

````diff
diff --git a/README.md b/README.md
--- a/README.md
+++ b/README.md
@@ -10,10 +10,11 @@ A web interface for the `restaurant-researcher` skill: research a venue by chatt
 
 - **Research by chat.** Ask about a restaurant in the chat. The app shows progress steps (address and hours, ratings, journey) and adds the place to the board. The chat is a column on the right on wide screens and a bottom sheet on phones.
 - **Card board.** Each place appears as a photo-led card with its Google rating, hygiene rating, price tier, opening status, a one-line reason it suits you, the route summary and a fit score out of 10. A card still being researched shows placeholder lines.
-- **Detail view.** Open a card to see the full picture: review quotes (positive and negative), the whole menu with dishes that match your taste marked, the reasoning behind the fit score and any misses, and the journey from Canary Wharf as a left-to-right strip with each leg's line and minutes. From there you can open the rating sheet to score a visit (dishes, cocktails, vibe, staff, service); saving is a demo for now. A saved place shows when its Google data was fetched and has a Refresh button. Google data is marked "Google Maps", and card photos name their author.
+- **Detail view.** Open a card to see the full picture: review quotes (positive and negative), the whole menu with dishes that match your taste marked, the reasoning behind the fit score and any misses, and the journey from Canary Wharf as a left-to-right strip with each leg's line and minutes. A saved or rated place shows when its Google data was fetched and has a Refresh button. Google data is marked "Google Maps", and card photos name their author.
+- **Ratings.** After a visit, give 1 to 5 stars to the place and to each dish and cocktail, with a note. Only you see them. The "Been" tab lists every place you rated, and your stars show on its card everywhere. Opening a place shows all your visits, to edit or delete. Rating a place takes it off "Want to try", with a button to keep it there.
 - **Compare.** Select two to four cards and compare taste fit, price, rating and journey time in one table.
 
-The current phase is frontend first. Chat replies come from built-in demo fixtures, so the UI can be built and tested before the research agent is connected; the header search and the save buttons already call the backend (`/api/searches`, `/api/bookmarks`).
+The current phase is frontend first. Chat replies come from built-in demo fixtures, so the UI can be built and tested before the research agent is connected; the header search, the save buttons and the ratings already call the backend (`/api/searches`, `/api/bookmarks`, `/api/visits`).
 
 ## How it works
 
@@ -29,7 +30,7 @@ flowchart LR
     H --> P[/api proxy to the api app/]
 ```
 
-The app is a single Next.js page. The header search posts the query to `/api/searches` through a narrow proxy and shows the places the api returns; the field's × button or Esc clears them. The board opens on the saved places, or on a search prompt when there are none. Each card and the detail view have a Save button, and the saved places are listed on the board's "Want to try" tab (`/api/bookmarks`). The detail view's Refresh button calls `/api/bookmarks/refresh`, the only call that fetches a saved place from Google again. The chat sends a query to a stub responder, which plays a short sequence of progress messages and then looks the place up by name (accent-insensitive) in a set of fixtures. A matching place is added to the board. Selecting cards enables the compare view. A typed `PlaceResult` model (overview; optional menu, taste fit, journey and existing rating, which cards hide when absent) is the contract the real research agent will fill later.
+The app is a single Next.js page. The header search posts the query to `/api/searches` through a narrow proxy and shows the places the api returns; the field's × button or Esc clears them. The board opens on the saved places, or on a search prompt when there are none. Each card and the detail view have a Save button, and the saved places are listed on the board's "Want to try" tab (`/api/bookmarks`). Visits load beside them (`/api/visits`); the cards of the "Been" tab load when it is first opened (`/api/visits/places`). The detail view's Refresh button calls `/api/bookmarks/refresh`, the only call that fetches a saved or rated place from Google again. The chat sends a query to a stub responder, which plays a short sequence of progress messages and then looks the place up by name (accent-insensitive) in a set of fixtures. A matching place is added to the board. Selecting cards enables the compare view. A typed `PlaceResult` model (overview; optional menu, taste fit and journey, which cards hide when absent) is the contract the real research agent will fill later.
 
 The app runs on Azure Container Apps behind Microsoft Entra Easy Auth: only approved users can reach it, and it scales to zero when idle.
 
````

- [ ] **Step 2: `docs/development.md`**

````diff
diff --git a/docs/development.md b/docs/development.md
--- a/docs/development.md
+++ b/docs/development.md
@@ -1,6 +1,6 @@
 # Development
 
-Run the frontend from `frontend/` and the backend from `backend/`. The header search and the save buttons call the backend through the `/api/*` proxy (`frontend/app/api/[...path]/route.ts`); the chat still answers from built-in fixtures in `frontend/app/fixtures/places.ts`. The frontend needs no environment variables to start; without `API_URL` a search answers "Search is unavailable right now"; see the web variables below.
+Run the frontend from `frontend/` and the backend from `backend/`. The header search, the save buttons and the ratings call the backend through the `/api/*` proxy (`frontend/app/api/[...path]/route.ts`); the chat still answers from built-in fixtures in `frontend/app/fixtures/places.ts`. The frontend needs no environment variables to start; without `API_URL` a search answers "Search is unavailable right now"; see the web variables below.
 
 ## Prerequisites
 
@@ -65,6 +65,8 @@ Saved places ("Want to try"): `GET /api/bookmarks` returns the signed-in user's
 
 Visits: `GET /api/visits` returns the signed-in user's visits with their dishes and cocktails, latest visit date first; `GET /api/visits/places` returns the visited places as cards and makes one Google photo call per card whose photo is not cached. `POST /api/visits` with `{"isNew": true|false, "visit": {...}}` creates or replaces one visit; the fields are listed in `backend/app/api/visits.py`, and every one must be present, `null` where empty. The browser makes the visit's UUID and sends `isNew: true` with every attempt to save a new visit: a retry after a `503` updates the same visit, also while the first attempt is still running, and an attempt that lands after a newer one changes nothing (it answers `200` with the visit it sent, while the newer one stays stored). A save that the page reported as failed can still be stored later by its thread; a new visit then also takes the place off "Want to try". A new visit also takes the place off "Want to try", in the same transaction. An edit (`isNew: false`) leaves that list alone and answers `404 {"error": "not found"}` when the visit is gone. `POST /api/visits/delete` with `{"id": "..."}` deletes one visit and may be repeated. An attempt to create a visit that is still running when the user deletes that visit can bring it back; deleting again removes it. All four routes answer `503 {"error": "visits unavailable"}` when the database fails or does not answer within 20 seconds. Visits are private to the user and kept in `rr.visits` and `rr.visit_items` (`backend/sql/006_visits.sql`, which also grants the backend identity `DELETE` on both). Without these tables the four routes answer `503`; refreshing a saved place still works.
 
+The page loads the visits beside the saved list, with the same waiting and the same "Try again", and the cards of "Been" once that tab is opened and a card is missing. Saving or deleting a visit is repeated 3 seconds after each `502` or `503`, always with the same id, and no new attempt starts once 90 seconds have passed; then the form stays open and offers "Save again". Closing the form ends the repeats, not an attempt already under way: that one may still be stored.
+
 Google's rules for showing Places data without a map: cards, the detail view and compare say "Google Maps", and a card photo names its author (`app/google-attribution.tsx`). A photo cached before `backend/sql/005_photo_credit.sql` has no author and is not shown until the place is fetched again. Apply the schema (`./scripts/apply-schema.sh`, `--dev` for local runs) before deploying or running a backend that reads these columns: without them the saved list fails and searches bypass the cache.
 
 The schema scripts in `backend/sql/` are idempotent and applied by the owner before the first deploy with `./scripts/apply-schema.sh`: it needs `az login`, `SQL_SERVER` and `SQL_DATABASE` in the shell and the caller's IP on the SQL server firewall, and on macOS Homebrew OpenSSL (`brew install openssl@3`; the script checks that its `lib/libssl.3.dylib` exists, sets `DYLD_LIBRARY_PATH` to that folder for the one run of the virtualenv's Python, and stops with one line naming `brew install openssl@3` when it is missing: the SQL driver opens OpenSSL by a fixed path under a Homebrew folder that no longer holds openssl@3, and macOS drops `DYLD_*` variables when poetry's launcher starts, so the script does not go through `poetry run` there); `--dry-run` and `--check` need none of them, and `--verify` only reads. `003_backend_identity.sql` and the grants in `004_bookmarks.sql` and `006_visits.sql` need the signed-in user to be the server's Microsoft Entra admin. The apps never run DDL. With `--dev` the same scripts build `rr_dev` for local runs, without any grant, and `--verify --dev` fails if anyone has been given access to it.
````

- [ ] **Step 3: commit**

```bash
git add README.md docs/development.md
git commit -m "RR-98: describe ratings"
```

## Task 5: checks and PR

- [ ] **Step 1:** Read every edited file. Delete the other comments that restate code, in a separate commit; if there are none, say so in the PR description.
- [ ] **Step 2:** Run `auditing-branch-changes`, push the branch, open a draft PR that names the spec and the owner steps. Add screenshots of Been, the form and the opened place, and a line `Comments: <path>: <reason>` for each file whose comment count grew.
- [ ] **Step 3:** Prove the removals once in the PR description:

```bash
grep -rnE "ScoreBar|score-bar|visit-drafts|alreadyRated" frontend/app frontend/e2e README.md docs/development.md
```

Expected: no output.

- [ ] **Step 4:** Run `./scripts/ci-local.sh`. Expected last line: `ci-local: all checks passed`.
- [ ] **Step 5:** When the draft's CI is green, run `gh pr ready`. Set this plan and the spec to `Status: done (PR #<n>)`.

## Owner steps before merging

1. `./scripts/apply-schema.sh --dev`. This is the first time the SQL runs.
2. Start the api (port 8000) and the web app as in `docs/development.md` ("A local run with the database" and the `npm run dev` line after it).
3. Search for a place, save it, press `Rate a visit`, give stars, add a dish, save. Expected: "... moved from Want to try to Been." Press `Keep it there`: the place is on both tabs.
4. Reload and open **Been**. Expected: the place with your stars and the date.
5. Prove that the visits are in the database, and its lock. **Stop the api and start it again with the same command**: without `SQL_SERVER` and `SQL_DATABASE` it keeps visits in memory only, and they are gone after a restart. Then paste this. It saves one new visit twice at the same moment, for the place with your latest visit, and makes no Google call:

```bash
python3 - <<'PY'
import json, sys, uuid
from concurrent.futures import ThreadPoolExecutor
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

API = "http://127.0.0.1:8000/api/visits"

def call(body=None):
    data = json.dumps(body).encode() if body else None
    try:
        with urlopen(Request(API, data, {"content-type": "application/json"}), timeout=120) as answer:
            return answer.status, json.load(answer)
    except HTTPError as error:
        return error.code, error.read().decode(errors="replace")[:200]
    except (URLError, TimeoutError) as error:
        sys.exit(f"STOP: no answer from the api: {error}")

def visits():
    status, body = call()
    if status != 200:
        sys.exit(f"STOP: the api answered {status}: {body}")
    return body["visits"]

stored = visits()
if not stored:
    sys.exit("STOP: no visits after the restart, so the api runs without the database "
             "(or no place was rated before the restart).")
last = stored[0]
visit_id = str(uuid.uuid4())

def attempt(name):
    items = [{"kind": "dish", "name": f"{name}{n}", "stars": 3} for n in range(1, 21)]
    visit = {"id": visit_id, "placeId": last["placeId"], "visitedOn": last["visitedOn"],
             "restaurant": None, "vibe": None, "staff": None, "service": None,
             "note": "Lock test", "items": items}
    return call({"isNew": True, "visit": visit})

with ThreadPoolExecutor(2) as pool:
    answers = list(pool.map(attempt, ["A", "B"]))
print(f"remove it: curl -s {API}/delete -H 'content-type: application/json' -d '{{\"id\": \"{visit_id}\"}}'")
statuses = [status for status, _ in answers]
found = [v for v in visits() if v["id"] == visit_id]
lines = [sorted({i["name"][0] for i in v["items"]}) + [len(v["items"])] for v in found]
ok = statuses == [200, 200] and lines in ([["A", 20]], [["B", 20]])
print("PASS" if ok else "FAIL", "statuses", statuses, "visits", len(found), "lines", lines)
for status, body in answers:
    if status != 200:
        print(status, body)
sys.exit(not ok)
PY
```

   Expected: a `remove it` line, then `PASS statuses [200, 200] visits 1 lines [['A', 20]]`, or the same with `B`. `STOP: no visits after the restart ...` means that the api runs without the database: set both variables, then start again at step 3. One pass can be luck: run it three times, without another restart. Remove each test visit with the `curl` line it prints (answer: `{"id": ...}`), or with `Delete` on the visit with the note "Lock test". The place also leaves Want to try, as after any new visit.
6. Reload, open the place, edit your visit, then delete it. Expected: the question with the visit's day first, then "No visits yet."
7. Change something in the form and press Esc. Expected: "Discard what you entered?"

## What each test catches

| Test | The bug only it catches |
|---|---|
| `uses the person's own day, on both sides of UTC` | today taken in UTC; a date shown a day early west of UTC (the module is loaded again after the time zone changes, because it builds its formatter once) |
| `keeps the newest first, also for two visits on one day` | a second visit on one day sorted below the first |
| `counts places, shows the latest stars given, ...` | stars of the latest visit even when it has none; Google calls before Been is opened |
| `says when there are no visits, without asking for cards` | a request for cards nobody has |
| `shows no count and no You line when the visits did not load, ...` | no way to load the visits again after a failure |
| `loads only the cards again when only they failed` | `Try again` that loads the wrong list |
| `reorders after an edit, keeps the place open ...` | the opened place vanishing with its last visit |
| `refreshes a place that is rated but no longer saved` | no Refresh button, or an old card, on Been |
| `moves the place from Want to try to Been ...` | the board jumping to Results when the list becomes empty; the keyboard focus lost with the card; `Keep it there` doing nothing |
| `puts a place rated again first on Been, ...` | the message for a loaded list the place was not on |
| `is not undone by lists that were asked for before the save ...` | an old list bringing the place back or hiding the new visit |
| `shows the visit as stored, with the message inside the open place` | the draft kept instead of the answer; `Keep it there` out of reach of the keyboard |
| `edits without touching Want to try, and says when the visit is gone` | an edit that takes the place off the list; a deleted visit that stays visible |
| `says when the place is not stored yet, ...` | a place the agent just found that cannot be rated on a second try |
| `ignores the late answer of an older save, ...` | old text replacing new text; a deleted visit coming back on screen |
| `says when deleting failed and deletes on the next try` | a failed delete that looks done |
| `closes only the form with Esc and gives the focus back` | one Esc closing form and place |
| `keeps a reopened form and its text when the abandoned save of that visit lands` | typed text lost to an older save, also when the form of the same visit was opened again |
| `does not bring back a visit found deleted when an older save answers` | a deleted visit coming back on screen after "This visit was deleted." |
| `offers no rating on the chat's demo places` | a rate button on a demo card |
| `says so on Been, then shows the visits without a click` | no waking line on Been |
| `repeats a save answered 503 or 502 with the same id ...` | no repeat after the proxy's timeout; editing while saving |
| `keeps everything typed after 90 seconds ...` | a form that closes or empties when saving fails |
| `says that closing cannot take a save back, and stops repeating it` | a promise to discard what was already sent; a new attempt after the form is closed |
| `saves what was entered: ...` | untrimmed names, lines in the wrong order, an empty note sent as text |
| `saves a visit with only a date` | a star or a dish made compulsory |
| `blocks Save while a line has stars but no name` | stars stored without a dish |
| `refuses no date and a future date, and takes today` | a future or empty date sent |
| `still saves a stored visit dated tomorrow, as after a flight west` | a stored visit that can no longer be edited |
| `stops at 40 lines` | a visit the api refuses |
| `closes at once when nothing was changed, ...` | a needless question on every edit |
| `asks before ... discards a changed form` (3) | text lost by `✕`, by Esc, by a click outside |
| `keeps the Tab key inside the form` | focus moving to the page behind |
| `clears the selected star when it is pressed again, ...` | the wrong number of stars filled |
| `is one Tab stop, moves with the arrow keys, ...` | stars out of reach of the keyboard; five Tab stops a row |
| `reaches each of the three tabs with the arrow keys ...` | the last tab not wrapping to the first |
| `tells two visits on one day apart and leaves out what has no stars` | two buttons with the same name; a delete question that does not say which visit; empty aspects listed |
| `offers a rating for a place from Google, never for a demo place` | a rate button on an opened demo place |
| Browser: `rate a place from Want to try, ...` | the page, proxy and api not fitting together over a reload |
| Browser: `the three tabs and the rating form fit` | tabs, form or stars too wide or too small at 360 px |

## Spec check

| Spec | Where |
|---|---|
| Card: rate button, `You` line, `Google` on the badge, none on demo places | `card.tsx` |
| Stars of the latest visit that has them, `no stars yet` | `YouLine` |
| Been: one card per place, latest first, count, empty text | `visits.ts`, `board.tsx` |
| Opening a place: all visits, newest first, `Edit`, `Delete` | `visit-history.tsx` |
| Form: date, four aspects, dishes, cocktails, note | `rating-sheet.tsx` |
| `Keep it there`, only for a new visit, only if the list had loaded | `saveVisit` and `notice` in `page.tsx` |
| Rule 1, 4: stars clear, lines dropped, limits, name needed | `StarInput`, `toVisit`, `hint` |
| Rule 2: order | `upsertVisit`; see "Known limits" |
| Rule 3: own time zone, no future date | `localDay`, `hint` |
| Rule 5: place can be saved again, counts as newly saved | `setWanted` puts it first |
| Rule 6: delete asks first; the last one takes the place off Been | `Question`, derived Been |
| Rule 7: discard question, failed save keeps the form | `close`, `save` in `rating-sheet.tsx` |
| Rule 8: edit of a deleted visit | `VisitGone` |
| Browser makes the id when the form opens; `isNew` kept on every retry | `newVisit` in `rate`, `untilAwake` |
| Refresh for rated places | `detail-overlay.tsx`, `refreshSaved` |
| Loading, waking, failed; no count and no `You` line before that | `LoadState`, `byPlace` |
| Save repeats for 90 seconds | `untilAwake` |
| First tab unchanged | `tab` in `page.tsx` is untouched |
| Radio groups, star names, thumb size | `stars.tsx` |
| Name field bug; demo drafts, `alreadyRated`, `ScoreBar` gone; one empty dish line | `rating-sheet.tsx`, Task 3 |

## Known limits

- The api sends no creation time. When an edit moves a visit to a day that has another visit, the two can swap places at the next page load. If both have stars for the place, the `You` stars on its card can change with them.
- No new attempt starts after 90 seconds, but the last one can take 60 more until the proxy gives up.
- A save the page reported as failed can still be stored a little later. The page shows it after a reload; `Save again` uses the same id, so it never becomes a second visit.
- A change made in a second browser tab or on another device shows here only after a reload.
