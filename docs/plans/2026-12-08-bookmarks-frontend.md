# Bookmarks, PR 2: the Want to try tab and the save buttons (plan)

- **Ticket:** RR-79
- **Repo:** `restaurant-researcher-app`
- **Tier:** non-trivial
- **Spec:** `docs/specs/2026-12-08-bookmarks.md`
- **Status:** done (PR #99). The shipped `board.tsx` also completes the ARIA tab pattern (tab ids, `aria-controls`, a labelled `tabpanel`, one tab stop, arrow keys, Home and End) which the code below leaves out; the branch audit asked for it.
- **Date:** 2026-12-08
- **Schematic:** `diagrams/2026-12-08-bookmarks-frontend.mmd`
- **Order:** the second of the spec's PRs. Branched from `main` after PR 1 (`2026-12-08-bookmarks-backend.md`) has merged and been deployed, so the buttons have an api to call. Run each command from the worktree root unless it says `cd frontend`.

## TL;DR

- Ships the browser side: a save button on each card and in the detail overlay, a `Want to try (n)` tab next to `Results` on the board, the list loaded when the page opens, optimistic updates with rollback and a short alert.
- One PR, 16 files (1 new source, 4 edited source, 4 new unit-test files, 2 edited unit-test files, 1 new browser spec, 2 edited e2e files, 2 docs files), about 700 changed lines (about 520 of them tests). Tests first: 35 new unit cases and 2 browser tests.
- No new dependency, no proxy change (the web proxy stays `GET` and `POST` only), no backend change.
- Owner actions: merge; after the Deploy of this PR, the live check in the spec (save, reload, list, remove, second device).
- Cost: every page open (not only opening the tab) loads the saved list and so triggers the Google photo calls described in the spec's "Cost" and question Q2; this PR changes no price.

## Cost estimate

No new paid call is written in this PR. Opening the page calls `GET /api/bookmarks`, whose answer builds cards (one Google photo call per saved place, kept in the api process for an hour). At `$7.00` per 1,000 above 1,000 free per month (Google pricing page, undated, read 2026-12-08), 20 saved places opened 30 times a month is about 600 calls, inside the cap if searches leave room; 50 places, about 1,500 calls and $3.50 above the cap. The spec's Q2 decides whether the saved tab shows photos at all.

## Architecture schematic

`diagrams/2026-12-08-bookmarks-frontend.mmd` (Mermaid `flowchart TB`: browser components, web app, backend; green new, amber changed, grey unchanged, with a legend).

## Facts that bind the code (checked 2026-12-08, main 18ba065)

1. `frontend/app/page.tsx` keeps the board's places, the open place and the rating sheet in client state; `Board` is a plain grid with no tabs; `Card` and `DetailOverlay` take no save props.
2. `frontend/e2e/selectors.ts` defines `cardOpenButton` as the first `button` role in the card, so the save button sits after the open button in the DOM (it is placed over the photo with CSS); a unit test pins that order.
3. The proxy exports `GET` and `POST` only and needs a same-origin JSON body on `POST` (`rejectUnlessSameOriginJson`); `setBookmark` sends `content-type: application/json`.
4. `page.test.tsx` stubbed `fetch` with an ordered list of answers; the page now also calls `GET /api/bookmarks` on mount, so that one test answers by URL.
5. The fixture cards (two seeded demo places, chat-found demo places) are not rows in `rr.places`; saving one answers 404 and rolls back (spec decision 7).
6. Verified 2026-12-08 on a scratch copy of `frontend/` with the repo's `node_modules` linked (no repo change): the new tests failed first (17 failed on the first version of the tests, 3 on the audit's additions, 8 on the load-state tests added after the specialist's review); with the code below 234 tests passed (199 existing plus 35 new), `tsc --noEmit` and `eslint app e2e` were clean, removing the pending-tap guard and the merge of early taps each failed exactly the matching test, and the fake api's new routes answered correctly when started on a free local port and queried with `curl`. The browser test `bookmarks.spec.ts` was linted and type-checked, **not run** (the sandbox cannot start Chromium); the PR's `build` job runs it.

## Task 1: tests first

**Files:** `frontend/app/bookmarks.test.ts`, `card-save.test.tsx`, `board-tabs.test.tsx`, `page-bookmarks.test.tsx` (all new), `frontend/app/board.test.tsx`, `frontend/app/page.test.tsx`

- [ ] **Step 1: `frontend/app/bookmarks.test.ts`:**

```ts
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyToggle, fetchBookmarks, mergeTaps, setBookmark } from "./bookmarks";
import { PLACES } from "./fixtures/places";

const [a, b, c] = PLACES;

afterEach(() => vi.unstubAllGlobals());

describe("fetchBookmarks", () => {
  it("returns the saved places from the api", async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ places: [a, b] }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await fetchBookmarks()).toEqual([a, b]);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/bookmarks");
  });

  it("rejects on an error status and on a body without places", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({}, { status: 503 })));
    await expect(fetchBookmarks()).rejects.toThrow("503");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ places: "x" })));
    await expect(fetchBookmarks()).rejects.toThrow("bad body");
  });
});

describe("setBookmark", () => {
  it("posts the place id and the wanted state as json", async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ placeId: "p1", saved: true }));
    vi.stubGlobal("fetch", fetchMock);
    await setBookmark("p1", true);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/bookmarks");
    expect(init.method).toBe("POST");
    expect(init.headers["content-type"]).toBe("application/json");
    expect(JSON.parse(init.body)).toEqual({ placeId: "p1", saved: true });
  });

  it("rejects when the api refuses", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({}, { status: 404 })));
    await expect(setBookmark("p1", true)).rejects.toThrow("404");
  });
});

describe("mergeTaps", () => {
  it("applies the taps made before the list arrived on top of the list", () => {
    const merged = mergeTaps(
      [a, b],
      [
        { place: c, save: true },
        { place: a, save: false },
      ],
    );
    expect(merged.map((p) => p.id)).toEqual([c.id, b.id]);
  });

  it("returns the list as it is when nothing was tapped", () => {
    expect(mergeTaps([a, b], [])).toEqual([a, b]);
  });
});

describe("applyToggle", () => {
  it("puts a newly saved place first and never twice", () => {
    expect(applyToggle([a, b], c, true).map((p) => p.id)).toEqual([c.id, a.id, b.id]);
    expect(applyToggle([a, b], b, true).map((p) => p.id)).toEqual([b.id, a.id]);
  });

  it("removes an unsaved place and ignores one that is not there", () => {
    expect(applyToggle([a, b], a, false)).toEqual([b]);
    expect(applyToggle([a], c, false)).toEqual([a]);
  });

  it("puts a place back at its old position, clamped to the list", () => {
    expect(applyToggle([a, c], b, true, 1).map((p) => p.id)).toEqual([a.id, b.id, c.id]);
    expect(applyToggle([a], b, true, 9).map((p) => p.id)).toEqual([a.id, b.id]);
    expect(applyToggle([a], b, true, -3).map((p) => p.id)).toEqual([b.id, a.id]);
  });
});
```

- [ ] **Step 2: `frontend/app/card-save.test.tsx`:**

```tsx
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Card } from "./card";
import { DetailOverlay } from "./detail-overlay";
import { PLACES } from "./fixtures/places";

const sabor = PLACES.find((p) => p.id === "sabor-mayfair")!;
const saveName = "Save Sabor to Want to try";

describe("Card save control", () => {
  it("shows an unpressed Save button that reports the place on click", async () => {
    const onToggleSave = vi.fn();
    render(
      <Card
        place={sabor}
        selected={false}
        onToggleSelect={vi.fn()}
        onOpen={vi.fn()}
        saved={false}
        onToggleSave={onToggleSave}
      />,
    );
    const button = screen.getByRole("button", { name: saveName });
    expect(button).toHaveAttribute("aria-pressed", "false");
    expect(button).toHaveTextContent("Save");
    await userEvent.click(button);
    expect(onToggleSave).toHaveBeenCalledWith(sabor);
  });

  it("shows a saved place as pressed", () => {
    render(
      <Card
        place={sabor}
        selected={false}
        onToggleSelect={vi.fn()}
        onOpen={vi.fn()}
        saved
        onToggleSave={vi.fn()}
      />,
    );
    const button = screen.getByRole("button", { name: saveName });
    expect(button).toHaveAttribute("aria-pressed", "true");
    expect(button).toHaveTextContent(/^✓ Save$/);
  });

  it("does not open the detail view when the save button is tapped", async () => {
    const onOpen = vi.fn();
    render(
      <Card
        place={sabor}
        selected={false}
        onToggleSelect={vi.fn()}
        onOpen={onOpen}
        saved={false}
        onToggleSave={vi.fn()}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: saveName }));
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("leaves the open button first among the card's buttons, whatever the save control", () => {
    render(
      <Card
        place={sabor}
        selected={false}
        onToggleSelect={vi.fn()}
        onOpen={vi.fn()}
        saved={false}
        onToggleSave={vi.fn()}
      />,
    );
    const first = screen.getAllByRole("button")[0];
    expect(first).toHaveTextContent("Sabor");
  });

  it("has no save control unless the parent passes a handler", () => {
    render(<Card place={sabor} selected={false} onToggleSelect={vi.fn()} onOpen={vi.fn()} />);
    expect(screen.queryByRole("button", { name: saveName })).toBeNull();
  });
});

describe("DetailOverlay save control", () => {
  it("shows Save, reports the place on click, and shows it as saved once saved", async () => {
    const onToggleSave = vi.fn();
    const { rerender } = render(
      <DetailOverlay
        place={sabor}
        onClose={vi.fn()}
        onRate={vi.fn()}
        saved={false}
        onToggleSave={onToggleSave}
      />,
    );
    const button = screen.getByRole("button", { name: saveName });
    expect(button).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(button);
    expect(onToggleSave).toHaveBeenCalledWith(sabor);
    rerender(
      <DetailOverlay place={sabor} onClose={vi.fn()} onRate={vi.fn()} saved onToggleSave={onToggleSave} />,
    );
    expect(screen.getByRole("button", { name: saveName })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: saveName })).toHaveTextContent(/^✓ Save$/);
  });

  it("has no save control unless the parent passes a handler", () => {
    render(<DetailOverlay place={sabor} onClose={vi.fn()} onRate={vi.fn()} />);
    expect(screen.queryByRole("button", { name: saveName })).toBeNull();
  });
});
```

- [ ] **Step 3: `frontend/app/board-tabs.test.tsx`:**

```tsx
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Board } from "./board";
import { PLACES } from "./fixtures/places";

const [fogo, sabor, padella] = PLACES;

function board(overrides: Partial<Parameters<typeof Board>[0]> = {}) {
  return (
    <Board
      places={[fogo]}
      savedPlaces={[sabor, padella]}
      savedStatus="loaded"
      onRetry={vi.fn()}
      tab="results"
      onTab={vi.fn()}
      onToggleSave={vi.fn()}
      selectedIds={[]}
      onToggleSelect={vi.fn()}
      onOpen={vi.fn()}
      onCompare={vi.fn()}
      {...overrides}
    />
  );
}

describe("Board tabs", () => {
  it("shows the results tab by default with the saved count on the other tab", () => {
    render(board());
    expect(screen.getByRole("tab", { name: "Results" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Want to try (2)" })).toHaveAttribute(
      "aria-selected",
      "false",
    );
    expect(screen.getByTestId(`card-${fogo.id}`)).toBeInTheDocument();
    expect(screen.queryByTestId(`card-${sabor.id}`)).toBeNull();
  });

  it("reports the tab the user taps", async () => {
    const onTab = vi.fn();
    render(board({ onTab }));
    await userEvent.click(screen.getByRole("tab", { name: "Want to try (2)" }));
    expect(onTab).toHaveBeenCalledWith("saved");
  });

  it("lists the saved places, in the given order, on the saved tab", () => {
    render(board({ tab: "saved" }));
    const ids = screen.getAllByTestId(/^card-/).map((el) => el.getAttribute("data-testid"));
    expect(ids).toEqual([`card-${sabor.id}`, `card-${padella.id}`]);
    expect(screen.queryByTestId(`card-${fogo.id}`)).toBeNull();
  });

  it("marks a result as saved when it is in the saved list", () => {
    render(board({ places: [sabor], savedPlaces: [sabor] }));
    expect(screen.getByRole("button", { name: "Save Sabor to Want to try" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("reports the place from a card's save button", async () => {
    const onToggleSave = vi.fn();
    render(board({ onToggleSave }));
    await userEvent.click(screen.getByRole("button", { name: /^Save .* to Want to try$/ }));
    expect(onToggleSave).toHaveBeenCalledWith(fogo);
  });

  it("shows no count and a loading line while the saved list loads", () => {
    render(board({ tab: "saved", savedPlaces: [], savedStatus: "loading" }));
    expect(screen.getByRole("tab", { name: "Want to try" })).toBeInTheDocument();
    expect(screen.getByText("Loading your saved places…")).toBeInTheDocument();
    expect(screen.queryByText(/nothing saved yet/i)).toBeNull();
  });

  it("says the load failed, with a retry, and never the empty text or a zero", async () => {
    const onRetry = vi.fn();
    render(board({ tab: "saved", savedPlaces: [], savedStatus: "failed", onRetry }));
    expect(screen.getByRole("tab", { name: "Want to try" })).toBeInTheDocument();
    expect(screen.getByText("Could not load your saved places.")).toBeInTheDocument();
    expect(screen.queryByText(/nothing saved yet/i)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it("says so when nothing is saved yet", () => {
    render(board({ tab: "saved", savedPlaces: [] }));
    expect(screen.getByRole("tab", { name: "Want to try (0)" })).toBeInTheDocument();
    expect(screen.getByText(/nothing saved yet/i)).toBeInTheDocument();
  });
});
```

- [ ] **Step 4: `frontend/app/page-bookmarks.test.tsx`:**

```tsx
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import Page from "./page";
import { PLACES } from "./fixtures/places";

const found = { ...PLACES[2], id: "found-one", name: "Found One" };
const kept = { ...PLACES[2], id: "kept-one", name: "Kept One" };

type Handler = (url: string, init?: RequestInit) => Response | Promise<Response>;

function stubApi(handler: Handler) {
  const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) =>
    Promise.resolve(handler(String(input), init)),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function bodies(fetchMock: ReturnType<typeof stubApi>, method: string) {
  return fetchMock.mock.calls
    .filter(([, init]) => init?.method === method)
    .map(([, init]) => JSON.parse(String(init?.body)));
}

afterEach(() => vi.unstubAllGlobals());

async function searchFor(text: string) {
  await userEvent.type(screen.getByLabelText("Search places"), `${text}{Enter}`);
}

describe("Page bookmarks", () => {
  it("loads the saved list when the page opens and shows it on the Want to try tab", async () => {
    stubApi((url) =>
      url === "/api/bookmarks" ? Response.json({ places: [kept] }) : Response.json({}, { status: 404 }),
    );
    render(<Page />);
    const tab = await screen.findByRole("tab", { name: "Want to try (1)" });
    await userEvent.click(tab);
    expect(screen.getByTestId("card-kept-one")).toBeInTheDocument();
    expect(screen.queryByTestId("card-sabor-mayfair")).toBeNull();
  });

  it("saves a result with one tap, counts it, and keeps it across a new search", async () => {
    const fetchMock = stubApi((url, init) => {
      if (url === "/api/bookmarks" && init?.method === "POST") {
        return Response.json({ placeId: "found-one", saved: true });
      }
      if (url === "/api/bookmarks") return Response.json({ places: [] });
      return Response.json({ id: "s1", query: "q", places: [found] });
    });
    render(<Page />);
    await searchFor("ramen");
    const button = await screen.findByRole("button", { name: "Save Found One to Want to try" });
    await userEvent.click(button);
    expect(await screen.findByRole("tab", { name: "Want to try (1)" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save Found One to Want to try" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(bodies(fetchMock, "POST").filter((b) => "placeId" in b)).toEqual([
      { placeId: "found-one", saved: true },
    ]);
    await userEvent.click(screen.getByRole("tab", { name: "Want to try (1)" }));
    expect(screen.getByTestId("card-found-one")).toBeInTheDocument();
  });

  it("removes a place from the list on the list itself", async () => {
    const fetchMock = stubApi((url, init) => {
      if (url === "/api/bookmarks" && init?.method === "POST") {
        return Response.json({ placeId: "kept-one", saved: false });
      }
      return Response.json({ places: [kept] });
    });
    render(<Page />);
    await userEvent.click(await screen.findByRole("tab", { name: "Want to try (1)" }));
    await userEvent.click(screen.getByRole("button", { name: "Save Kept One to Want to try" }));
    expect(await screen.findByRole("tab", { name: "Want to try (0)" })).toBeInTheDocument();
    expect(screen.queryByTestId("card-kept-one")).toBeNull();
    expect(screen.getByText(/nothing saved yet/i)).toBeInTheDocument();
    expect(bodies(fetchMock, "POST")).toEqual([{ placeId: "kept-one", saved: false }]);
  });

  it("undoes a save the api refuses and says so", async () => {
    stubApi((url, init) => {
      if (url === "/api/bookmarks" && init?.method === "POST") {
        return Response.json({ error: "unknown place" }, { status: 404 });
      }
      if (url === "/api/bookmarks") return Response.json({ places: [] });
      return Response.json({ id: "s1", query: "q", places: [found] });
    });
    render(<Page />);
    await searchFor("ramen");
    await userEvent.click(await screen.findByRole("button", { name: "Save Found One to Want to try" }));
    expect(await screen.findByTestId("save-error")).toHaveTextContent(
      "Could not update Want to try. Try again.",
    );
    expect(screen.getByRole("tab", { name: "Want to try (0)" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save Found One to Want to try" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("puts a place back where it was when removing it fails", async () => {
    const a = { ...PLACES[2], id: "a", name: "Aaa" };
    const b = { ...PLACES[2], id: "b", name: "Bbb" };
    stubApi((url, init) =>
      url === "/api/bookmarks" && init?.method === "POST"
        ? Response.json({ error: "bookmarks unavailable" }, { status: 503 })
        : Response.json({ places: [a, b] }),
    );
    render(<Page />);
    await userEvent.click(await screen.findByRole("tab", { name: "Want to try (2)" }));
    await userEvent.click(screen.getByRole("button", { name: "Save Aaa to Want to try" }));
    await screen.findByTestId("save-error");
    const ids = screen.getAllByTestId(/^card-/).map((el) => el.getAttribute("data-testid"));
    expect(ids).toEqual(["card-a", "card-b"]);
  });

  it("opens a saved place's detail view and saves from there", async () => {
    const fetchMock = stubApi((url, init) =>
      url === "/api/bookmarks" && init?.method === "POST"
        ? Response.json({ placeId: "kept-one", saved: false })
        : Response.json({ places: [kept] }),
    );
    render(<Page />);
    await userEvent.click(await screen.findByRole("tab", { name: "Want to try (1)" }));
    await userEvent.click(screen.getByRole("button", { name: /^Kept One/ }));
    const overlay = await screen.findByTestId("detail-overlay");
    await userEvent.click(
      overlay.querySelector('button[aria-pressed="true"]') as HTMLButtonElement,
    );
    await waitFor(() => expect(bodies(fetchMock, "POST")).toHaveLength(1));
    expect(bodies(fetchMock, "POST")[0]).toEqual({ placeId: "kept-one", saved: false });
  });

  it("goes back to the results when a search answers while the saved tab is open", async () => {
    stubApi((url) =>
      url === "/api/bookmarks"
        ? Response.json({ places: [kept] })
        : Response.json({ id: "s1", query: "q", places: [found] }),
    );
    render(<Page />);
    await userEvent.click(await screen.findByRole("tab", { name: "Want to try (1)" }));
    await searchFor("ramen");
    expect(await screen.findByTestId("card-found-one")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Results" })).toHaveAttribute("aria-selected", "true");
  });

  it("says the saved list could not be loaded, never shows it as empty, and loads it on retry", async () => {
    let attempts = 0;
    stubApi(() => {
      attempts += 1;
      return attempts === 1 ? Response.json({}, { status: 503 }) : Response.json({ places: [kept] });
    });
    render(<Page />);
    await userEvent.click(await screen.findByRole("tab", { name: "Want to try" }));
    expect(await screen.findByText("Could not load your saved places.")).toBeInTheDocument();
    expect(screen.queryByText(/nothing saved yet/i)).toBeNull();
    expect(screen.queryByRole("tab", { name: /\(0\)/ })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("tab", { name: "Want to try (1)" })).toBeInTheDocument();
    expect(screen.getByTestId("card-kept-one")).toBeInTheDocument();
    expect(screen.queryByText("Could not load your saved places.")).toBeNull();
  });

  it("keeps a save tapped before the list arrived", async () => {
    let release: (response: Response) => void = () => undefined;
    const late = new Promise<Response>((resolve) => (release = resolve));
    stubApi((url, init) => {
      if (url === "/api/bookmarks" && init?.method === "POST") {
        return Response.json({ placeId: "found-one", saved: true });
      }
      if (url === "/api/bookmarks") return late;
      return Response.json({ id: "s1", query: "q", places: [found] });
    });
    render(<Page />);
    await searchFor("ramen");
    await userEvent.click(await screen.findByRole("button", { name: "Save Found One to Want to try" }));
    release(Response.json({ places: [kept] }));
    await userEvent.click(await screen.findByRole("tab", { name: "Want to try (2)" }));
    const ids = screen.getAllByTestId(/^card-/).map((el) => el.getAttribute("data-testid"));
    expect(ids).toEqual(["card-found-one", "card-kept-one"]);
  });

  it("ignores a second tap on a place while its request is still pending", async () => {
    let release: (response: Response) => void = () => undefined;
    const slow = new Promise<Response>((resolve) => (release = resolve));
    const fetchMock = stubApi((url, init) => {
      if (url === "/api/bookmarks" && init?.method === "POST") return slow;
      if (url === "/api/bookmarks") return Response.json({ places: [] });
      return Response.json({ id: "s1", query: "q", places: [found] });
    });
    render(<Page />);
    await searchFor("ramen");
    const button = await screen.findByRole("button", { name: "Save Found One to Want to try" });
    await userEvent.click(button);
    await userEvent.click(button);
    const bookmarkBodies = () => bodies(fetchMock, "POST").filter((b) => "placeId" in b);
    expect(bookmarkBodies()).toEqual([{ placeId: "found-one", saved: true }]);
    await act(async () => release(Response.json({ placeId: "found-one", saved: true })));
    await userEvent.click(screen.getByRole("button", { name: "Save Found One to Want to try" }));
    await waitFor(() => expect(bookmarkBodies()).toHaveLength(2));
    expect(bookmarkBodies()[1]).toEqual({ placeId: "found-one", saved: false });
  });

  it("still shows the results when the saved list cannot be loaded", async () => {
    stubApi(() => Response.json({}, { status: 503 }));
    render(<Page />);
    expect(await screen.findByRole("tab", { name: "Want to try" })).toBeInTheDocument();
    expect(screen.getByTestId("card-sabor-mayfair")).toBeInTheDocument();
  });
});
```

- [ ] **Step 5: adapt `frontend/app/board.test.tsx`.** After `const two = PLACES.slice(0, 2);` add

```tsx
const tabProps = {
  savedPlaces: [],
  savedStatus: "loaded" as const,
  onRetry: vi.fn(),
  tab: "results" as const,
  onTab: vi.fn(),
  onToggleSave: vi.fn(),
};
```

and add `{...tabProps}` as the first prop of each of the three `<Board ...>` renders (`<Board {...tabProps} places={[]} ... />`, `<Board {...tabProps} places={two} ... />`, and in the multi-line one `<Board` followed by a new line `{...tabProps}`).

- [ ] **Step 6: adapt `frontend/app/page.test.tsx`.** In the test `replaces the seeded board with the search results and keeps it on an error`, replace the `vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(...).mockResolvedValueOnce(...))` block with:

```tsx
    const answers = [
      Response.json({ id: "s1", query: "q", places: [found] }),
      Response.json({ error: "x" }, { status: 502 }),
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) =>
        Promise.resolve(
          String(input) === "/api/bookmarks" ? Response.json({ places: [] }) : answers.shift()!,
        ),
      ),
    );
```

- [ ] **Step 7: run, expect red.**

```bash
cd frontend && npx vitest run
```

Expected: failures in the four new test files (`bookmarks.test.ts` cannot import `./bookmarks`, so that whole file fails; the card, board and page tests fail on the missing buttons, tabs and states); the existing tests still pass.

## Task 2: the code

**Files:** `frontend/app/bookmarks.ts` (new), `card.tsx`, `detail-overlay.tsx`, `board.tsx`, `page.tsx`

- [ ] **Step 1: `frontend/app/bookmarks.ts`:**

```ts
import type { PlaceResult } from "./types";

export async function fetchBookmarks(): Promise<PlaceResult[]> {
  const response = await fetch("/api/bookmarks");
  if (!response.ok) throw new Error(`bookmarks failed: ${response.status}`);
  const body = (await response.json()) as { places?: PlaceResult[] };
  if (!Array.isArray(body.places)) throw new Error("bookmarks failed: bad body");
  return body.places;
}

export async function setBookmark(placeId: string, saved: boolean): Promise<void> {
  const response = await fetch("/api/bookmarks", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ placeId, saved }),
  });
  if (!response.ok) throw new Error(`bookmark failed: ${response.status}`);
}

export type Tap = { place: PlaceResult; save: boolean };

/** A list that arrives late, with the saves and removals tapped meanwhile applied on top. */
export function mergeTaps(found: PlaceResult[], taps: Tap[]): PlaceResult[] {
  return taps.reduce((list, tap) => applyToggle(list, tap.place, tap.save), found);
}

/** The list after saving (newest first, or back at `index`) or removing a place. */
export function applyToggle(
  list: PlaceResult[],
  place: PlaceResult,
  save: boolean,
  index = 0,
): PlaceResult[] {
  const rest = list.filter((p) => p.id !== place.id);
  if (!save) return rest;
  const at = Math.min(Math.max(index, 0), rest.length);
  return [...rest.slice(0, at), place, ...rest.slice(at)];
}
```

- [ ] **Step 2: `card.tsx`.** Replace the `Card` signature block

```tsx
export function Card({
  place,
  selected,
  onToggleSelect,
  onOpen,
}: {
  place: PlaceResult;
  selected: boolean;
  onToggleSelect: (id: string) => void;
  onOpen: (id: string) => void;
}) {
```

with

```tsx
export function SaveButton({
  place,
  saved,
  onToggleSave,
  className,
}: {
  place: PlaceResult;
  saved: boolean;
  onToggleSave: (place: PlaceResult) => void;
  className: string;
}) {
  return (
    <button
      type="button"
      aria-pressed={saved}
      aria-label={`Save ${place.name} to Want to try`}
      onClick={() => onToggleSave(place)}
      className={`${className} ${saved ? "bg-ink text-paper" : "bg-surface/90 text-ink"}`}
    >
      {saved ? "✓ Save" : "Save"}
    </button>
  );
}

export function Card({
  place,
  selected,
  onToggleSelect,
  onOpen,
  saved = false,
  onToggleSave,
}: {
  place: PlaceResult;
  selected: boolean;
  onToggleSelect: (id: string) => void;
  onOpen: (id: string) => void;
  saved?: boolean;
  onToggleSave?: (place: PlaceResult) => void;
}) {
```

and replace the card's closing

```tsx
          </span>
        )}
      </button>
    </div>
  );
}
```

with

```tsx
          </span>
        )}
      </button>
      {onToggleSave && (
        <SaveButton
          place={place}
          saved={saved}
          onToggleSave={onToggleSave}
          className="absolute top-2 left-2 rounded-sm px-1.5 py-0.5 text-xs font-semibold"
        />
      )}
    </div>
  );
}
```

- [ ] **Step 3: `detail-overlay.tsx`.** Add `import { SaveButton } from "./card";` after the `PlaceResult` import. Replace the component's props

```tsx
export function DetailOverlay({
  place,
  onClose,
  onRate,
}: {
  place: PlaceResult;
  onClose: () => void;
  onRate: () => void;
}) {
```

with

```tsx
export function DetailOverlay({
  place,
  onClose,
  onRate,
  saved = false,
  onToggleSave,
}: {
  place: PlaceResult;
  onClose: () => void;
  onRate: () => void;
  saved?: boolean;
  onToggleSave?: (place: PlaceResult) => void;
}) {
```

and replace the close button

```tsx
          <button type="button" onClick={onClose} aria-label="Close" className="text-muted">
            ✕
          </button>
```

with

```tsx
          <div className="flex flex-shrink-0 items-center gap-3">
            {onToggleSave && (
              <SaveButton
                place={place}
                saved={saved}
                onToggleSave={onToggleSave}
                className="rounded-sm border border-hairline px-2 py-1 text-sm font-semibold"
              />
            )}
            <button type="button" onClick={onClose} aria-label="Close" className="text-muted">
              ✕
            </button>
          </div>
```

- [ ] **Step 4: `frontend/app/board.tsx`.** Replace the whole file with:

```tsx
import type { PlaceResult } from "./types";
import { Card } from "./card";

export type BoardTab = "results" | "saved";
export type SavedStatus = "loading" | "failed" | "loaded";

function tabClass(active: boolean): string {
  return `rounded-sm px-3 py-1 text-sm font-semibold ${
    active ? "bg-ink text-paper" : "border border-hairline text-ink"
  }`;
}

export function Board({
  places,
  savedPlaces,
  savedStatus,
  onRetry,
  tab,
  onTab,
  onToggleSave,
  selectedIds,
  onToggleSelect,
  onOpen,
  onCompare,
}: {
  places: PlaceResult[];
  savedPlaces: PlaceResult[];
  savedStatus: SavedStatus;
  onRetry: () => void;
  tab: BoardTab;
  onTab: (tab: BoardTab) => void;
  onToggleSave: (place: PlaceResult) => void;
  selectedIds: string[];
  onToggleSelect: (id: string) => void;
  onOpen: (id: string) => void;
  onCompare: () => void;
}) {
  const savedIds = new Set(savedPlaces.map((p) => p.id));
  const shown = tab === "results" ? places : savedPlaces;
  return (
    <div className="relative min-w-0 flex-1 overflow-y-auto bg-paper p-4 pb-24">
      <div role="tablist" aria-label="Board" className="mb-3 flex gap-2">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "results"}
          onClick={() => onTab("results")}
          className={tabClass(tab === "results")}
        >
          Results
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "saved"}
          onClick={() => onTab("saved")}
          className={tabClass(tab === "saved")}
        >
          {savedStatus === "loaded" ? `Want to try (${savedPlaces.length})` : "Want to try"}
        </button>
      </div>
      {tab === "saved" && savedStatus === "loading" ? (
        <p className="text-sm text-muted">Loading your saved places…</p>
      ) : tab === "saved" && savedStatus === "failed" ? (
        <div className="flex flex-col items-start gap-2 text-sm text-ink">
          <p>Could not load your saved places.</p>
          <button
            type="button"
            onClick={onRetry}
            className="rounded-sm border border-hairline px-3 py-1 font-semibold"
          >
            Try again
          </button>
        </div>
      ) : shown.length === 0 ? (
        <p className="text-sm text-muted">
          {tab === "results"
            ? "Ask about a place in the chat to add it to the board."
            : "Nothing saved yet. Tap Save on a place to keep it here."}
        </p>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {shown.map((place) => (
            <Card
              key={place.id}
              place={place}
              selected={selectedIds.includes(place.id)}
              onToggleSelect={onToggleSelect}
              onOpen={onOpen}
              saved={savedIds.has(place.id)}
              onToggleSave={onToggleSave}
            />
          ))}
        </div>
      )}
      {selectedIds.length >= 2 && (
        <button
          type="button"
          onClick={onCompare}
          className="fixed bottom-6 left-1/2 z-40 -translate-x-1/2 rounded-sm bg-ink px-5 py-2 text-sm font-semibold text-paper"
        >
          Compare {selectedIds.length} selected
        </button>
      )}
    </div>
  );
}
```

- [ ] **Step 5: `frontend/app/page.tsx`.** Make these edits:
  - `import { useState } from "react";` becomes `import { useCallback, useEffect, useRef, useState } from "react";`.
  - `import { Board } from "./board";` becomes `import { Board, type BoardTab, type SavedStatus } from "./board";`, and add `import { applyToggle, fetchBookmarks, mergeTaps, setBookmark, type Tap } from "./bookmarks";` on the next line.
  - In `showResults` and in `addPlace`, add `setTab("results");` as the first line of each function body (a new search, or a place the chat adds, returns the board to the Results tab).
  - Before `function addPlace(place: PlaceResult) {` insert:
    ```tsx
      const [saved, setSaved] = useState<PlaceResult[]>([]);
      const [tab, setTab] = useState<BoardTab>("results");
      const [saveFailed, setSaveFailed] = useState(false);

      const [savedStatus, setSavedStatus] = useState<SavedStatus>("loading");
      const mounted = useRef(true);
      // Taps made before the list arrived, applied on top of it when it does.
      const taps = useRef(new Map<string, Tap>());
      const pending = useRef(new Set<string>());

      const loadSaved = useCallback(async () => {
        try {
          const found = await fetchBookmarks();
          if (!mounted.current) return;
          setSaved(mergeTaps(found, [...taps.current.values()]));
          taps.current.clear();
          setSavedStatus("loaded");
        } catch {
          if (mounted.current) setSavedStatus("failed");
        }
      }, []);

      useEffect(() => {
        mounted.current = true;
        void loadSaved();
        return () => {
          mounted.current = false;
        };
      }, [loadSaved]);

      function retryLoadSaved() {
        setSavedStatus("loading");
        void loadSaved();
      }

      async function toggleSave(place: PlaceResult) {
        if (pending.current.has(place.id)) return;
        const index = saved.findIndex((p) => p.id === place.id);
        const save = index === -1;
        pending.current.add(place.id);
        if (savedStatus !== "loaded") taps.current.set(place.id, { place, save });
        setSaveFailed(false);
        setSaved((prev) => applyToggle(prev, place, save));
        try {
          await setBookmark(place.id, save);
        } catch {
          taps.current.delete(place.id);
          setSaved((prev) => applyToggle(prev, place, !save, index));
          setSaveFailed(true);
        } finally {
          pending.current.delete(place.id);
        }
      }

    ```
  - Replace the three lines `const openPlace = ...`, `const ratingPlace = ...`, `const comparedPlaces = ...` with:
    ```tsx
      const known = [...places, ...saved.filter((s) => !places.some((p) => p.id === s.id))];
      const openPlace = known.find((p) => p.id === openId) ?? null;
      const ratingPlace = known.find((p) => p.id === rating?.placeId) ?? null;
      const comparedPlaces = known.filter((p) => selectedIds.includes(p.id));
    ```
  - In `<Board ...>` add `savedPlaces={saved}`, `savedStatus={savedStatus}`, `onRetry={retryLoadSaved}`, `tab={tab}`, `onTab={setTab}`, `onToggleSave={toggleSave}` after `places={places}`.
  - After `<ChatPanel onPlaceFound={addPlace} />` and its closing `</div>` (the `flex min-h-0 flex-1` row) insert:
    ```tsx
          {saveFailed && (
            <p
              role="alert"
              data-testid="save-error"
              className="fixed bottom-3 left-3 z-40 rounded-sm bg-surface px-3 py-2 text-sm text-ink shadow"
            >
              Could not update Want to try. Try again.
            </p>
          )}
    ```
  - In `<DetailOverlay ...>` add `saved={saved.some((s) => s.id === openPlace.id)}` and `onToggleSave={toggleSave}` after `onClose={() => setOpenId(null)}`.

- [ ] **Step 6: run, expect green, then the whole frontend gate.**

```bash
cd frontend && npx vitest run
```

Expected: `Test Files  29 passed (29)`, `Tests  234 passed (234)`.

```bash
cd frontend && npx tsc --noEmit && npm run lint && npm run build
```

Expected: no output from `tsc`; ESLint clean; the production build succeeds.

## Task 3: the browser test and its fakes

**Files:** `frontend/e2e/fake-api.mjs`, `frontend/e2e/selectors.ts`, `frontend/e2e/bookmarks.spec.ts` (new)

- [ ] **Step 1: `fake-api.mjs`.** Replace the header comment's last sentences and add the routes: in the file header replace `1.5 s; one containing "fail" gets 502. Port: E2E_API_PORT (default 3918).` with `1.5 s; one containing "fail" gets 502. GET and POST /api/bookmarks keep a\n// per-user list in memory (404 for a place the searches never returned).\n// Port: E2E_API_PORT (default 3918).` Then, before `const server = createServer(...)`, insert:

```js
const known = [place("ramen-one", "Ramen One"), place("ramen-two", "Ramen Two")];
// Saved places per signed-in user, newest first; they last as long as the server.
const saved = new Map();

function bookmarks(request, response) {
  const user = request.headers["x-ms-client-principal-id"];
  if (!user) return json(response, 401, { error: "sign-in required" });
  if (request.method === "GET") return json(response, 200, { places: saved.get(user) ?? [] });
  let raw = "";
  request.on("data", (chunk) => (raw += chunk));
  request.on("end", () => {
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return json(response, 422, { error: "invalid body" });
    }
    const found = known.find((p) => p.id === body.placeId);
    if (body.saved === true && !found) return json(response, 404, { error: "unknown place" });
    const rest = (saved.get(user) ?? []).filter((p) => p.id !== body.placeId);
    saved.set(user, body.saved === true ? [found, ...rest] : rest);
    json(response, 200, { placeId: body.placeId, saved: body.saved });
  });
}
```

Inside the server callback, after the `/health` branch, add:

```js
  if (request.url === "/api/bookmarks" && ["GET", "POST"].includes(request.method ?? "")) {
    return bookmarks(request, response);
  }
```

and replace `places: [place("ramen-one", "Ramen One"), place("ramen-two", "Ramen Two")],` in the search answer with `places: known,`.

- [ ] **Step 2: `selectors.ts`.** Before `export const openChatButton` add:

```ts
export const saveButton = (page: Page, placeName: string) =>
  page.getByRole("button", { name: `Save ${placeName} to Want to try` });
export const savedTab = (page: Page, count: number) =>
  page.getByRole("tab", { name: `Want to try (${count})` });
export const anySavedTab = (page: Page) => page.getByRole("tab", { name: /^Want to try/ });
```

- [ ] **Step 3: `bookmarks.spec.ts`:**

```ts
import { expect, test } from "@playwright/test";
import { anySavedTab, card, saveButton, savedTab, searchInput } from "./selectors";

// Tests run in parallel against one fake api that keeps each user's saved list,
// so the test that saves has a user of its own.
test.describe("saving", () => {
  test.use({ extraHTTPHeaders: { "x-ms-client-principal-id": "e2e-bookmarks" } });

  test.afterEach(async ({ page }) => {
    await page.request.post("/api/bookmarks", { data: { placeId: "ramen-one", saved: false } });
  });

  test("a saved result is on Want to try after a reload and can be removed from the list", async ({ page }) => {
    await page.goto("/");
    await searchInput(page).fill("ramen");
    await searchInput(page).press("Enter");
    await expect(card(page, "ramen-one")).toBeVisible();
    await saveButton(page, "Ramen One").click();
    await expect(savedTab(page, 1)).toBeVisible();

    await page.reload();
    await expect(savedTab(page, 1)).toBeVisible();
    await savedTab(page, 1).click();
    await expect(card(page, "ramen-one")).toBeVisible();
    await expect(card(page, "ramen-two")).toHaveCount(0);

    await saveButton(page, "Ramen One").click();
    await expect(savedTab(page, 0)).toBeVisible();
    await expect(card(page, "ramen-one")).toHaveCount(0);
  });
});

test.describe("at 360 px", () => {
  test.use({ viewport: { width: 360, height: 740 } });

  test("the tabs fit the phone width", async ({ page }) => {
    await page.goto("/");
    const tab = (await anySavedTab(page).boundingBox())!;
    expect(tab.x).toBeGreaterThanOrEqual(0);
    expect(tab.x + tab.width).toBeLessThanOrEqual(360);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  });
});
```

- [ ] **Step 4: gates.**

```bash
cd frontend && npx tsc --noEmit && npx eslint app e2e
```

Expected: no output. Then, where Chromium runs: `npm run build && npm run e2e` (expected: all browser tests pass, including `bookmarks.spec.ts`); in a sandbox that cannot start Chromium the PR's `build` job is the proof.

## Task 4: docs

**Files:** `AGENTS.md`, `README.md`, `deployment/README.md`, `docs/development.md`

- [ ] **Step 0: the sentences that go stale.** In `AGENTS.md`, replace `Only the header search is wired to the frontend.` with `The header search and the bookmarks are wired to the frontend.`; in `README.md`, in line 16 replace `the header search already calls the backend's \`/api/searches\`.` with `the header search and the save buttons already call the backend (\`/api/searches\`, \`/api/bookmarks\`).` and in the paragraph that begins `The app is a single Next.js page.` add, right after `with the places the api returns.`, the sentence ` Each card and the detail view have a Save button, and the saved places are listed on the board's "Want to try" tab (\`/api/bookmarks\`).`; in `deployment/README.md` line 3 replace `the header search calls the backend through \`/api/*\`` with `the header search and the save buttons call the backend through \`/api/*\``.
- [ ] **Step 1:** in the `frontend/` bullet of "What this is", replace `the header search bar (\`app/search-bar.tsx\`) calls it.` with `the header search bar (\`app/search-bar.tsx\`) and the save buttons and the "Want to try" tab (\`app/bookmarks.ts\`, \`app/board.tsx\`) call it (\`/api/bookmarks\`).`
- [ ] **Step 2:** `docs/development.md`: in the first paragraph, replace `The header search calls the backend through the \`/api/*\` proxy (\`frontend/app/api/[...path]/route.ts\`);` with `The header search and the save buttons call the backend through the \`/api/*\` proxy (\`frontend/app/api/[...path]/route.ts\`);`.
- [ ] **Step 3:** check both sentences read correctly in place (`git diff -U0 AGENTS.md docs/development.md`).

## Task 5: gates, PR and the owner's live check

- [ ] **Step 1:** `./scripts/rules/run.sh` if `scripts/rules/` exists on the branch (`comment-count`: `bookmarks.ts` adds one doc comment on `applyToggle`, `fake-api.mjs` two, each a constraint or a contract; add a `Comments:` line per file whose count grows); `./scripts/ci-local.sh` until green (outside a sandbox that cannot start Chromium).
- [ ] **Step 2:** run `auditing-branch-changes`; commit (two lines at most, no trailer); then, in a separate commit, delete every comment in the edited files that restates the code or narrates a change (read `page.tsx` whole: it holds several; keep constraint and security comments) and every test the new ones make redundant; if there is nothing to delete, say so in the PR description; open a draft PR (RR-79, the spec path, the `Comments:` lines, the audit result, and a screenshot of the board with the tab and a saved card, or the owner's local-run choice); `gh pr ready` after the draft's CI run has finished.
- [ ] **Step 3:** when this PR and PR 1 are merged, set `Status:` in the spec and both plans to `done (PR #a, PR #b)`.

### Owner's live check (after PR 1 is deployed with the schema applied, and this PR is deployed)

1. Open the site, sign in, search for a place type. 2. Tap **Save** on a result: the button shows a check mark (**✓ Save**) and the second tab reads **Want to try (1)**. 3. Reload the page: the tab still reads **Want to try (1)**. 4. Open the tab: the card is there, newest first. 5. Open the card, tap **✓ Save** in the overlay (the button is filled while the place is saved): the card leaves the list and the count drops to 0. If the tab reads **Want to try** with no count and says "Could not load your saved places.", the database was waking: press **Try again**. 6. Open the site on another device signed in as you: the same list. An error line "Could not update Want to try. Try again." means the api refused: tell me, with the time, and I read the api log.
