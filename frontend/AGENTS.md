# frontend/AGENTS.md

- `app/api/[...path]/route.ts` is the proxy to the api app, `app/api/copilotkit/[[...slug]]/route.ts` the CopilotKit runtime route to the agent app. Both accept a POST only as same-origin JSON.
- The CopilotKit route takes only POST, accepts four runtime methods and replaces the agent's error text. Keep these limits when you change it.
- The chat panel talks to the agent through the CopilotKit route (`app/providers.tsx`, `app/chat-panel.tsx`). Keep `enableInspector={false}` and pass no `a2ui`: the advisory accepted in `scripts/audit-gate.mjs` rests on A2UI staying off.
- Read environment variables at request time. A `next.config` rewrite would bake them into the image.
- Use the colour and font tokens in `app/globals.css`.
- Design mobile-first from 360 px; `e2e/mobile.spec.ts` guards that width.
- Browser tests need no network: they start `e2e/fake-api.mjs` and `e2e/fake-agent.mjs` and send the sign-in header, so they exercise the signed-in path.
- `next dev` rewrites the block below when the Next.js version changes it. Commit that change; write own rules above the block.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
