# Board first view and clearing search results: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans (inline). Steps use checkbox (`- [ ]`) syntax.

- **Ticket:** RR-86
- **Repo:** `restaurant-researcher-app`
- **Tier:** small
- **Spec:** `docs/specs/2026-12-13-board-first-view.md`
- **Status:** done (PR #106)
- **Date:** 2026-12-13
- **Schematic:** `diagrams/2026-12-13-board-first-view.mmd`

## TL;DR

- The board opens on the user's `Want to try` list, or a search prompt when nothing is saved; the two demo cards go.
- A `×` button and Esc in the header search clear the results and return to that view.
- Frontend only: one PR, no backend, no dependency, no cost.
- Owner: local run or merge, then a Deploy.

## Architecture

```mermaid
flowchart TB
  subgraph browser["Browser (frontend/app)"]
    PAGE["page.tsx: results or first view, tab, clear"]
    SEARCH["search-bar.tsx: clear button, Esc"]
    BOARD["board.tsx: prompt and no-results text"]
    SEED["demo seed cards"]
  end
  subgraph web["Web app"]
    PROXY["/api/* proxy"]
  end
  subgraph backend["Backend api app"]
    API["/api/searches, /api/bookmarks"]
  end
  SEARCH -->|"onResults, onClear"| PAGE --> BOARD
  PAGE -->|"fetch"| PROXY --> API
  SEARCH -->|"fetch"| PROXY
  SEED -.->|"removed"| PAGE
  classDef changed fill:#ffe0b2,stroke:#ef6c00,color:#000
  classDef unchanged fill:#eeeeee,stroke:#757575,color:#000
  classDef removed fill:#eeeeee,stroke:#757575,color:#000,stroke-dasharray:4
  class PAGE,SEARCH,BOARD changed
  class PROXY,API unchanged
  class SEED removed
  LEGEND["Legend: amber changed, grey unchanged, dashed removed"]:::unchanged
```

## Global constraints

- Prompt, exact: `Search for a place above. Tap Save to keep it on Want to try.`
- No results, exact: `No places found. Try another search.`
- Clear button accessible name, exact: `Clear search`.
- Run from the worktree root unless a step says `cd frontend`. Branch `rr-86-code` from `origin/main`; `cd frontend && npm ci` once.

## Review focus

1. Clear while a search runs: the late answer must not return (test in Task 1).
2. Saved list still loading or failed on first open: never the "nothing saved" prompt (Task 2).
3. Removing the last saved place on the first view: no tab jump (Task 2).
4. Clear with compare panel or selection open: both reset (`clearResults`, Task 2).
5. 360 px: the field with its `×` still fits (Task 3).

## Task 1: Clear button and Esc in the search bar

**Files:** modify `frontend/app/search-bar.tsx`; test `frontend/app/search-bar.test.tsx`.

**Produces:** `SearchBar({ onResults, onClear?, hasResults?, searchFn? })`.

- [x] **Step 1: Failing tests.** Add inside `describe("SearchBar", ...)`:

```tsx
  it("offers clear only when there is something to clear", async () => {
    const onClear = vi.fn();
    const { rerender } = render(<SearchBar onResults={vi.fn()} onClear={onClear} />);
    expect(screen.queryByRole("button", { name: "Clear search" })).toBeNull();
    await userEvent.type(screen.getByLabelText("Search places"), "{Escape}");
    expect(onClear).not.toHaveBeenCalled();
    rerender(<SearchBar onResults={vi.fn()} onClear={onClear} hasResults />);
    await userEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(onClear).toHaveBeenCalledOnce();
    expect(screen.getByLabelText("Search places")).toHaveFocus();
  });

  it("clears the typed text with Esc", async () => {
    const onClear = vi.fn();
    render(<SearchBar onResults={vi.fn()} onClear={onClear} />);
    const input = screen.getByLabelText("Search places");
    await userEvent.type(input, "ramen{Escape}");
    expect(input).toHaveValue("");
    expect(onClear).toHaveBeenCalledOnce();
  });

  it("ignores the answer of a search that was cleared while running", async () => {
    let finish: (p: typeof ONE) => void = () => {};
    const searchFn = vi.fn().mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const onResults = vi.fn();
    render(<SearchBar onResults={onResults} searchFn={searchFn} />);
    await userEvent.type(screen.getByLabelText("Search places"), "ramen{Enter}");
    await userEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(screen.getByRole("button", { name: "Search" })).toBeEnabled();
    await act(async () => finish(ONE));
    expect(onResults).not.toHaveBeenCalled();
  });
```

and change the first import line of testing-library to `import { act, render, screen, waitFor } from "@testing-library/react";`.

- [x] **Step 2:** `cd frontend && npx vitest run app/search-bar.test.tsx`. Expected: the three new tests FAIL (no `Clear search` button; `onClear` not called).

- [x] **Step 3: Implement.** In `search-bar.tsx`, change the import to `import { useRef, useState, type FormEvent } from "react";` and replace the whole `SearchBar` function with:

```tsx
export function SearchBar({
  onResults,
  onClear,
  hasResults = false,
  searchFn = searchPlaces,
}: {
  onResults: (places: PlaceResult[]) => void;
  onClear?: () => void;
  hasResults?: boolean;
  searchFn?: SearchFn;
}) {
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const latestSearch = useRef(0);
  const clearable = hasResults || query !== "";

  async function submit(event: FormEvent) {
    event.preventDefault();
    const text = query.trim();
    if (!text || busy) return;
    const search = ++latestSearch.current;
    setBusy(true);
    setFailed(false);
    try {
      const found = await searchFn(text);
      if (search === latestSearch.current) onResults(found);
    } catch {
      if (search === latestSearch.current) setFailed(true);
    } finally {
      if (search === latestSearch.current) setBusy(false);
    }
  }

  function clear() {
    latestSearch.current += 1;
    setQuery("");
    setBusy(false);
    setFailed(false);
    onClear?.();
    inputRef.current?.focus();
  }

  return (
    <form
      role="search"
      onSubmit={submit}
      className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:ml-auto sm:w-auto"
    >
      <div className="relative min-w-0 flex-1 sm:w-64 sm:flex-none">
        <input
          ref={inputRef}
          type="search"
          aria-label="Search places"
          placeholder="Search places…"
          maxLength={300}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            if (clearable) clear();
          }}
          className="w-full rounded-sm border border-hairline bg-paper py-1.5 pl-3 pr-8 text-sm text-ink [&::-webkit-search-cancel-button]:appearance-none"
        />
        {clearable && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={clear}
            className="absolute inset-y-0 right-0 px-2.5 text-muted"
          >
            ×
          </button>
        )}
      </div>
      <button
        type="submit"
        disabled={busy}
        className="rounded-sm bg-ink px-3 py-1.5 text-sm font-semibold text-paper disabled:opacity-60"
      >
        {busy ? "Searching…" : "Search"}
      </button>
      {failed && (
        <p role="alert" data-testid="search-error" className="w-full text-sm text-ink">
          Search is unavailable right now. Try again.
        </p>
      )}
    </form>
  );
}
```

- [x] **Step 4:** `cd frontend && npx vitest run app/search-bar.test.tsx`. Expected: 7 SearchBar tests and 2 `searchPlaces` tests PASS.
- [x] **Step 5:** `git add frontend/app/search-bar.tsx frontend/app/search-bar.test.tsx && git commit -m "RR-86: clear the search with a button or Esc"`

## Task 2: First view on the page and board

**Files:** modify `frontend/app/page.tsx`, `frontend/app/board.tsx`; tests `frontend/app/board.test.tsx`, `frontend/app/page.test.tsx`, `frontend/app/page-bookmarks.test.tsx`.

**Consumes:** Task 1's `onClear`, `hasResults`. **Produces:** `Board` prop `places: PlaceResult[] | null`.

- [x] **Step 1: Failing tests.**

`board.test.tsx`: replace the first test with:

```tsx
  it("prompts for a search before one has run, and says so when it found nothing", () => {
    const props = { ...tabProps, selectedIds: [], onToggleSelect: vi.fn(), onOpen: vi.fn(), onCompare: vi.fn() };
    const { rerender } = render(<Board {...props} places={null} />);
    expect(
      screen.getByText("Search for a place above. Tap Save to keep it on Want to try."),
    ).toBeInTheDocument();
    rerender(<Board {...props} places={[]} />);
    expect(screen.getByText("No places found. Try another search.")).toBeInTheDocument();
  });
```

`page.test.tsx`: replace the first test with:

```tsx
  it("opens with a search prompt and no demo cards when nothing is saved", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ places: [] })));
    render(<Page />);
    const header = within(screen.getByRole("banner"));
    expect(header.getByText("Tonight")).toBeInTheDocument();
    expect(header.getByText("from Canary Wharf")).toBeInTheDocument();
    expect(await screen.findByText(/search for a place above/i)).toBeInTheDocument();
    expect(screen.queryAllByTestId(/^card-/)).toEqual([]);
  });
```

In its second test: rename it to `"shows the search results and keeps them on an error"` and delete the line `expect(screen.queryByTestId("card-sabor-mayfair")).toBeNull();`.

`page-bookmarks.test.tsx`:

1. Replace the first test with:

```tsx
  it("opens on the saved list when it has places", async () => {
    stubApi((url) =>
      url === "/api/bookmarks" ? Response.json({ places: [kept] }) : Response.json({}, { status: 404 }),
    );
    render(<Page />);
    expect(await screen.findByTestId("card-kept-one")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Want to try (1)" })).toHaveAttribute("aria-selected", "true");
  });
```

2. In `"removes a place from the list on the list itself"` replace the line `await userEvent.click(await screen.findByRole("tab", { name: "Want to try (1)" }));` with `await screen.findByTestId("card-kept-one");` (the test then also proves the tab does not move).

3. Replace the last test (`"still shows the results when the saved list cannot be loaded"`) with:

```tsx
  it("shows the failed load on the first view, never the empty prompt", async () => {
    stubApi(() => Response.json({}, { status: 503 }));
    render(<Page />);
    expect(await screen.findByText("Could not load your saved places.")).toBeInTheDocument();
    expect(screen.queryByText(/search for a place above/i)).toBeNull();
  });
```

4. Add:

```tsx
  it("returns to the saved list when the results are cleared", async () => {
    stubApi((url) =>
      url === "/api/bookmarks"
        ? Response.json({ places: [kept] })
        : Response.json({ id: "s1", query: "q", places: [found] }),
    );
    render(<Page />);
    await screen.findByTestId("card-kept-one");
    await searchFor("ramen");
    await screen.findByTestId("card-found-one");
    await userEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(screen.getByTestId("card-kept-one")).toBeInTheDocument();
    expect(screen.queryByTestId("card-found-one")).toBeNull();
    expect(screen.getByRole("tab", { name: "Want to try (1)" })).toHaveAttribute("aria-selected", "true");
  });
```

- [x] **Step 2:** `cd frontend && npx vitest run app/board.test.tsx app/page.test.tsx app/page-bookmarks.test.tsx`. Expected: FAIL (no prompt text, demo cards present, saved list not on the first view).

- [x] **Step 3: Implement `board.tsx`.** Change the prop type `places: PlaceResult[];` to `places: PlaceResult[] | null;`, replace `const shown = tab === "results" ? places : savedPlaces;` with `const shown = tab === "results" ? (places ?? []) : savedPlaces;`, and replace the empty-state paragraph's expression with:

```tsx
            {tab === "saved"
              ? "Nothing saved yet. Tap Save on a place to keep it here."
              : places === null
                ? "Search for a place above. Tap Save to keep it on Want to try."
                : "No places found. Try another search."}
```

- [x] **Step 4: Implement `page.tsx`.**
  - Delete the `PLACES` import and everything from the comment `// Seeds the board` to the end of `seedPlaces()`.
  - Replace `const [places, setPlaces] = useState<PlaceResult[]>(seedPlaces);` with `const [results, setResults] = useState<PlaceResult[] | null>(null);`.
  - Replace `const [tab, setTab] = useState<BoardTab>("results");` with `const [pickedTab, setPickedTab] = useState<BoardTab | null>(null);`.
  - After the `savedStatus` state add: `const tab = pickedTab ?? (savedStatus === "loaded" && saved.length === 0 ? "results" : "saved");`
  - In `toggleSave`, directly after the `pending` guard, add `setPickedTab(tab);`.
  - Replace `addPlace`, `showResults` with, and add `clearResults`:

```tsx
  function addPlace(place: PlaceResult) {
    setPickedTab("results");
    setResults((prev) =>
      prev?.some((p) => p.id === place.id) ? prev : [...(prev ?? []), place]
    );
  }

  function resetBoard(found: PlaceResult[] | null, next: BoardTab | null) {
    setResults(found);
    setPickedTab(next);
    setSelectedIds([]);
    setOpenId(null);
    setComparing(false);
  }
```

  - Replace `const known = ...` with:

```tsx
  const known = [...(results ?? []), ...saved.filter((s) => !results?.some((p) => p.id === s.id))];
```

  - In the JSX: `<SearchBar onResults={(found) => resetBoard(found, "results")} onClear={() => resetBoard(null, null)} hasResults={results !== null} />`, and on `Board`: `places={results}`, `onTab={setPickedTab}`.

- [x] **Step 5:** `cd frontend && npm test && npm run lint && npx tsc --noEmit`. Expected: all pass, no errors.
- [x] **Step 6:** `git add frontend/app && git commit -m "RR-86: open on the saved list or a search prompt, no demo cards"`

## Task 3: Browser tests

**Files:** modify `frontend/e2e/selectors.ts`, `app.spec.ts`, `mobile.spec.ts`, `search.spec.ts`, `bookmarks.spec.ts`.

- [x] **Step 1: Selectors.** Replace `searchButton` with the following and add the two after it. `exact` is needed because `Clear search` contains `Search`.

```ts
export const searchButton = (page: Page, name: "Search" | "Searching…") =>
  page.getByRole("button", { name, exact: true });
export const clearSearchButton = (page: Page) => page.getByRole("button", { name: "Clear search" });
export const searchPrompt = (page: Page) => page.getByText("Search for a place above.");
```

- [x] **Step 2: `search.spec.ts`.** Import `clearSearchButton` and `searchPrompt`. Replace the first test with:

```ts
test("search shows busy and the api's results; clearing returns to the first view", async ({ page }) => {
  await page.goto("/");
  await expect(searchPrompt(page)).toBeVisible();
  await searchInput(page).fill("slow ramen");
  await searchInput(page).press("Enter");
  await expect(searchButton(page, "Searching…")).toBeDisabled();
  await expect(card(page, "ramen-one")).toBeVisible();
  await expect(card(page, "ramen-two")).toBeVisible();
  await expect(searchButton(page, "Search")).toBeEnabled();

  await clearSearchButton(page).click();
  await expect(card(page, "ramen-one")).toHaveCount(0);
  await expect(searchPrompt(page)).toBeVisible();
  await expect(searchInput(page)).toHaveValue("");
  await expect(searchInput(page)).toBeFocused();

  await searchInput(page).fill("ramen");
  await searchInput(page).press("Enter");
  await expect(card(page, "ramen-one")).toBeVisible();
  await searchInput(page).press("Escape");
  await expect(card(page, "ramen-one")).toHaveCount(0);
  await expect(searchPrompt(page)).toBeVisible();
});
```

In the second test replace `await expect(card(page, "sabor-mayfair")).toBeVisible();` with `await expect(searchPrompt(page)).toBeVisible();`.

- [x] **Step 3: `bookmarks.spec.ts`.** Replace the two lines after `await page.reload();` (`await expect(savedTab(page, 1)).toBeVisible();` and `await savedTab(page, 1).click();`) with:

```ts
    await expect(savedTab(page, 1)).toHaveAttribute("aria-selected", "true");
```

- [x] **Step 4: `app.spec.ts`.** Import `searchInput` and `searchPrompt`. Add below `const FOGO`:

```ts
// The stub plays three 600 ms steps (about 1.8 s). The timeout leaves room for
// slow runners but fails if the delays double.
async function askChat(page: Page, name: string) {
  await chatInput(page).fill(name);
  await chatInput(page).press("Enter");
  await expect(chatMessages(page)).toContainText(`Added ${name} to the board.`, { timeout: 3000 });
}
```

with `import { expect, test, type Page } from "@playwright/test";`.

In the boot test replace everything from `await page.goto("/");` to `await selectCheckbox(page, "Padella").check();` with:

```ts
  await page.goto("/");
  await expect(searchPrompt(page)).toBeVisible();
  await searchInput(page).fill("ramen");
  await searchInput(page).press("Enter");

  // At 1280 px the board has two columns: the cards sit side by side.
  const first = (await card(page, "ramen-one").boundingBox())!;
  const second = (await card(page, "ramen-two").boundingBox())!;
  expect(Math.abs(first.y - second.y)).toBeLessThan(2);
  expect(second.x).toBeGreaterThan(first.x + first.width / 2);

  // Selecting two cards shows the compare button only if React hydrated.
  await selectCheckbox(page, "Ramen One").check();
  await selectCheckbox(page, "Ramen Two").check();
```

In the chat test replace the lines from `await chatInput(page).fill("Fogo de Chão");` to the `toContainText("Added Fogo de Chão...` expectation (with its comment) with `await askChat(page, "Fogo de Chão");`, and add `await askChat(page, "Sabor");` directly after `await expect(card(page, FOGO)).toBeVisible();`.

- [x] **Step 5: `mobile.spec.ts`.** Delete the lines from `// One column:` to `expect(seeded.width)...`. Replace the `fill`/`press`/`toContainText("Added ...")` lines after the chat-sheet assertions with:

```ts
  for (const name of ["Fogo de Chão", "Sabor"]) {
    await chatInput(page).fill(name);
    await chatInput(page).press("Enter");
    await expect(chatMessages(page)).toContainText(`Added ${name} to the board.`, {
      timeout: 3000,
    });
  }
```

and after `await expect(chatInput(page)).toBeHidden();` (the one following `closeChatButton`) add:

```ts
  expect((await card(page, FOGO).boundingBox())!.width).toBeGreaterThan(WIDTH - 40);
```

- [x] **Step 6:** `cd frontend && npm run build && npm run e2e`. Expected: all browser tests pass. `git add frontend/e2e && git commit -m "RR-86: browser tests for the first view and clearing"`
- [x] **Step 7: Comment cleanup.** Delete in `mobile.spec.ts` the comments `// The chat is a bottom sheet…`, `// Overlay and its route map…`, `// Rating sheet stacks…`, `// Compare panel fits too.`; in `app.spec.ts` `// The overlay stays inside…` and `// Scrolling reaches…`. `cd frontend && npm run lint`; `git add frontend/e2e && git commit -m "RR-86: drop comments that restate the browser tests"`

## Task 4: Docs and gates

- [x] **Step 1: `README.md`.** In "The current phase is frontend first." replace `Chat replies and the seeded cards come from built-in demo fixtures` with `Chat replies come from built-in demo fixtures`. In "The app is a single Next.js page." replace `and replaces the board with the places the api returns.` with `and shows the places the api returns; the field's × button or Esc clears them. The board opens on the saved places, or on a search prompt when there are none.`
- [x] **Step 2:** Set `Status: done (PR #n)` in this plan and the spec; `git add README.md docs && git commit -m "RR-86: docs"`
- [x] **Step 3:** `./scripts/ci-local.sh`. Expected: green up to `actionlint`, which already fails on `main` with the local shellcheck in untouched workflow files.
- [x] **Step 4:** Run `auditing-branch-changes`; open a draft PR; after its CI, `gh pr ready`; wait for checks and the AI review.
- [ ] **Step 5: Owner gate (local run or merge).** Open the site: no demo cards. Search, press `×`: back to the saved list or the prompt. Search again, press Esc: the same.
