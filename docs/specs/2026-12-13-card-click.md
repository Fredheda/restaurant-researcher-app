# Open a card by clicking anywhere on it

- **Ticket:** RR-90
- **Tier:** small; the coordinator reviews spec and plan
- **Status:** done (PR #115)
- **Date:** 2026-12-13
- **Plan:** `../plans/2026-12-13-card-click.md`

## Problem

Owner, 2026-12-13: clicking a search result card only works on the title.

Measured in Chromium on the built app: only the text block opens the card. The photo area (the top half of the card) and the bottom strip do nothing, because the open button covers only the text.

## Behaviour

- A click anywhere on a card opens the detail view.
- "Compare", "Save" and the credit links keep their own action and do not open the card.
- The keyboard is unchanged: one "open" button per card, no control inside another.

## Approaches

| Approach | Trade-off |
|---|---|
| **Stretch the open button over the card with CSS (chosen)** | A few classes; controls must sit above it |
| Click handler on the card | Every control must stop the event; a mouse-only target |
| Move the photo inside the button | Leaves the footer dead; links cannot go inside a button |
