# Frontend F6b-2: the chat on the agent

Ticket: RR-66 (umbrella RR-62, RR-43). Spec: `../specs/2026-11-22-frontend-f6b-copilotkit-client.md`, "Client (F6b-2)".
Status: done (PR #PRNUM).

## TL;DR

- `app/providers.tsx` puts `CopilotKitProvider` around the page; `ChatPanel` runs the agent through `useAgent`; `stub-responder.ts` is gone.
- Text answers only. The agent's `show_places` and `open_place` tools are RR-44.
- Owner actions: merge; hold the deploy until RR-44 is merged too. Cost: none until deployed, then one model run per message.

## What differs from the spec, and why

| Spec (2026-11-22) | Now | Reason |
|---|---|---|
| Seed Fogo de Chão on the board | no seeds; the browser tests get the researched places from the fake api (search "demo") | RR-86 removed the demo cards |
| "The provider sets the inspector off explicitly" | `enableInspector={false}` | in CopilotKit 1.90 `showDevConsole` no longer controls the inspector |
| Input disabled while connecting | only Send and the suggestions are disabled | a disabled input cannot take the focus when the phone sheet opens; typed text is kept |
| Provider `onError` sets the error state | `ChatPanel` listens for errors during its own run and reads the connection status; the provider's `onError` does nothing | the state stays in the panel, and CopilotKit does not log the error's text |
| `running` from `agent.isRunning` | set around `runAgent` | covers the time before the run starts, so a second send cannot slip in |
| Empty card says "Results land on the board." | sentence removed | true again with RR-44 |
| A test keeps A2UI off | `runtime.test.ts`: the runtime info reports `a2uiEnabled: false` | the accepted zod advisory rests on it |

## Steps

- [x] Failing tests: `chat-panel.test.tsx` (real provider, fake `fetch`), `ready` in `chat-view.test.tsx`, `e2e/chat.spec.ts` at 1280 and 360 px plus a failed turn.
- [x] Provider, panel, `ready` state; stub and `onPlaceFound` removed; the panel's `useEffect` replaced by `flushSync` and focus in the click handler.
- [x] Docs; cleanup commit; first-load size before and after in the PR.
