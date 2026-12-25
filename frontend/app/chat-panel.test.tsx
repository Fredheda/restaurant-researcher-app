import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AGENT_ID } from "./agent";
import { ChatPanel } from "./chat-panel";
import { Providers } from "./providers";

const ERROR_LINE =
  "The assistant is unavailable. If this keeps happening your session may have expired: reload the page.";

type RunInput = {
  threadId: string;
  runId: string;
  messages: { role: string; content: string }[];
};
type Envelope = { method: string; body?: RunInput };

const info = () =>
  Response.json({ version: "1", mode: "sse", agents: { [AGENT_ID]: { name: AGENT_ID, description: "" } } });

function stream(events: object[]) {
  return new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""), {
    headers: { "content-type": "text/event-stream" },
  });
}

function answer(input: RunInput) {
  const messageId = `${input.runId}-a`;
  return stream([
    { type: "RUN_STARTED", threadId: input.threadId, runId: input.runId },
    { type: "TEXT_MESSAGE_START", messageId, role: "assistant" },
    {
      type: "TEXT_MESSAGE_CONTENT",
      messageId,
      delta: `You asked: ${input.messages.filter((m) => m.role === "user").at(-1)?.content}`,
    },
    { type: "TEXT_MESSAGE_END", messageId },
    { type: "RUN_FINISHED", threadId: input.threadId, runId: input.runId },
  ]);
}

function stubRuntime(
  run: (input: RunInput) => Response | Promise<Response>,
  onInfo: () => Response | Promise<Response> = info,
) {
  const runs: RunInput[] = [];
  vi.stubGlobal("fetch", async (url: RequestInfo | URL, init?: RequestInit) => {
    if (String(url) !== "/api/copilotkit" || init?.method !== "POST") {
      return new Response(null, { status: 405 });
    }
    const { method, body } = JSON.parse(String(init.body)) as Envelope;
    if (method === "info") return onInfo();
    if (method !== "agent/run" || !body) return new Response(null, { status: 404 });
    runs.push(body);
    return run(body);
  });
  return runs;
}

const input = () => screen.getByPlaceholderText("Ask about a place…");
const log = () => screen.getByTestId("chat-messages");
const renderPanel = () => render(<ChatPanel />, { wrapper: Providers });

async function ask(text: string) {
  await screen.findByText("● places · hygiene");
  await userEvent.type(input(), `${text}{Enter}`);
}

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("ChatPanel", () => {
  it("connects, then shows the agent's answer to a typed message", async () => {
    let connect: (response: Response) => void = () => undefined;
    const runs = stubRuntime(answer, () => new Promise((resolve) => (connect = resolve)));
    renderPanel();
    expect(screen.getByText("● connecting")).toBeInTheDocument();
    await vi.waitFor(() => connect(info()));
    await ask("ramen in Soho");
    expect(await screen.findByText("You asked: ramen in Soho")).toBeInTheDocument();
    expect(screen.getAllByText("ramen in Soho")).toHaveLength(1);
    expect(runs).toHaveLength(1);
  });

  it("shows the fixed line, not the error's text, when a run fails, and clears it on the next send", async () => {
    let calls = 0;
    stubRuntime((run) => {
      calls += 1;
      return calls === 1
        ? stream([
            { type: "RUN_STARTED", threadId: run.threadId, runId: run.runId },
            { type: "RUN_ERROR", message: "MARKER-SECRET", code: "AGENT_ERROR" },
          ])
        : answer(run);
    });
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    renderPanel();
    await ask("first");
    expect(await screen.findByText(ERROR_LINE)).toBeInTheDocument();
    expect(log()).not.toHaveTextContent("MARKER-SECRET");
    expect(JSON.stringify(logged.mock.calls)).not.toContain("MARKER-SECRET");
    await ask("second");
    expect(await screen.findByText("You asked: second")).toBeInTheDocument();
    expect(screen.queryByText(ERROR_LINE)).toBeNull();
  });

  it("shows the same line when the request itself fails, as with an expired session", async () => {
    stubRuntime(() => Promise.reject(new TypeError("Failed to fetch")));
    renderPanel();
    await ask("hello");
    expect(await screen.findByText(ERROR_LINE)).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("shows the same line when it cannot connect at all", async () => {
    stubRuntime(answer, () => Promise.reject(new TypeError("Failed to fetch")));
    renderPanel();
    expect(await screen.findByText(ERROR_LINE)).toBeInTheDocument();
    expect(screen.queryByText("● connecting")).toBeNull();
  });
});
