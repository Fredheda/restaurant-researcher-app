# Frontend F7: the chat puts places on the board

Ticket: RR-44 (epic RR-1). Follows `2026-12-25-frontend-f6b2-chat-on-agent.md`.
Status: done (see the PR of RR-44).

## TL;DR

- The page gives the agent two tools: `show_places(search_id)` loads that search from `GET /api/searches/{id}` and replaces the board; `open_place(place_id)` opens the details.
- The backend and its system prompt already name both tools and do not change.
- Owner actions: merge. This lifts the deploy hold of RR-66. Cost: one more model call for each tool the agent uses.

## Decisions

| Question | Choice | Reason |
|---|---|---|
| Where the tools live | `app/board-tools.ts`, used by `ChatPanel`; the page passes three props | board state stays in `page.tsx` |
| The ticket's `placesRef` guard | the ids of the places the page has, passed as the tool's dependency | CopilotKit registers the tool again when they change, so no ref is needed |
| A search that cannot be loaded, a place the page does not have | the tool answers in words | the agent can still answer; a thrown error would show the error line and end the turn |
| Both tools in one answer | the board updates before `show_places` returns | `open_place` then finds the new places |
| Tool parameters | `zod` 4.6.7 as a direct dependency | the version already installed and in the page's scripts through CopilotKit |
