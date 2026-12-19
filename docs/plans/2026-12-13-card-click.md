# Open a card by clicking anywhere on it: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Spec:** `../specs/2026-12-13-card-click.md`

## TL;DR

- The whole card opens the detail view; its controls keep their own action.
- One small PR, frontend only, after PR #111 is merged (it adds the credit links).
- Owner actions: merge, deploy yes.
- Cost: none.

## Schematic

Source: `diagrams/2026-12-13-card-click.mmd`.

```mermaid
flowchart TB
    subgraph browser [Browser]
        B[Open button stretched over the card]
        C[Compare, Save, credit links above it]
        D[Detail view]
        B --> D
        C --> C
    end
    classDef changed fill:#ffe8b3,stroke:#8a6d00
    classDef same fill:#eeeeee,stroke:#888888
    class B,C changed
    class D same
    subgraph legend [Legend]
        L2[changed]:::changed
        L3[unchanged]:::same
    end
```

## Global Constraints

- One open button per card; no interactive element inside another.
- No click handler on the card `div`. No new dependency.

## Review Focus

- A control painted under the stretched button cannot be clicked: the browser test clicks "Compare" and a credit link; the existing saving test clicks "Save".
- jsdom has no layout, so only the browser test can catch this.

---

### Task 1: Stretch the open button

**Files:**
- Modify: `frontend/app/card.tsx`, `frontend/app/google-attribution.tsx`
- Test: `frontend/e2e/search.spec.ts`, `frontend/e2e/selectors.ts`, `frontend/e2e/fake-api.mjs`

- [x] **Step 1: Write the failing browser test**

`frontend/e2e/fake-api.mjs`, in `place`, after `source: "google",`:

```js
  photoCredit: { author: "Ann Author", authorUrl: "https://example.com/ann", mapsUrl: null },
```

`frontend/e2e/selectors.ts`, after `cardOpenButton`:

```ts
export const cardLink = (page: Page, id: string, name: string) =>
  card(page, id).getByRole("link", { name });
```

Append to `frontend/e2e/search.spec.ts` (add `card`, `cardLink`, `closeButton`, `detailOverlay`, `searchInput`, `selectCheckbox` to its import from `./selectors`, without repeating any already there):

```ts
test("a card opens from its picture, and its own controls stay usable", async ({ page }) => {
  await page.goto("/");
  await searchInput(page).fill("ramen");
  await searchInput(page).press("Enter");
  const box = (await card(page, "ramen-two").boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + 60);
  await expect(detailOverlay(page)).toBeVisible();
  await closeButton(detailOverlay(page)).click();
  await selectCheckbox(page, "Ramen Two").check();
  await expect(detailOverlay(page)).toHaveCount(0);
  // trial: fails when something covers the link, without leaving the app
  await cardLink(page, "ramen-two", "Ann Author").click({ trial: true });
});
```

- [x] **Step 2: Run it**

Run: `cd frontend && npm run build && npm run e2e`
Expected: 1 failed (the detail view does not open).

- [x] **Step 3: Implement**

Also added: `isolate` on the card `div`, so `z-10` stays inside the card and cannot paint over an overlay.

`frontend/app/card.tsx`, the open button:

```tsx
        className="flex flex-1 flex-col gap-1.5 p-3 text-left after:absolute after:inset-0"
```

and on the "Compare" `label`, add `z-10` to its classes:

```tsx
      <label className="absolute top-2 right-2 z-10 flex items-center gap-1 rounded-sm bg-surface/90 px-1.5 py-0.5 text-xs text-ink">
```

`frontend/app/google-attribution.tsx`, the link:

```tsx
    <a href={href} target="_blank" rel="noreferrer" className="relative z-10 underline">
```

- [x] **Step 4: Run all frontend checks**

Run: `cd frontend && npm test && npm run lint && npx tsc --noEmit && npm run build && npm run e2e`
Expected: all pass.

- [x] **Step 5: Commit**

```bash
git add frontend
git commit -m "RR-90: open a card by clicking anywhere on it"
```

- [x] **Step 6: Finish**

Set the spec to `Status: done (PR #<n>)`, tick this plan, commit, run `./scripts/ci-local.sh`, audit, open the PR.

## Owner gates

- After Deploy: search, then click a card's picture; the detail view opens. Click "Compare" and "Save"; it does not.
