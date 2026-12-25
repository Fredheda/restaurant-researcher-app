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

function callTool(input: RunInput, name: string, args: object) {
  const toolCallId = `${input.runId}-call`;
  return stream([
    { type: "RUN_STARTED", threadId: input.threadId, runId: input.runId },
    { type: "TOOL_CALL_START", toolCallId, toolCallName: name },
    { type: "TOOL_CALL_ARGS", toolCallId, delta: JSON.stringify(args) },
    { type: "TOOL_CALL_END", toolCallId },
    { type: "RUN_FINISHED", threadId: input.threadId, runId: input.runId },
  ]);
}

const toolResults = (run: RunInput) =>
  run.messages.filter((m) => m.role === "tool").map((m) => m.content);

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

function renderPanel(placeIds: string[] = []) {
  const props = { placeIds, onShowPlaces: vi.fn(), onOpenPlace: vi.fn() };
  render(<ChatPanel {...props} />, { wrapper: Providers });
  return props;
}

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
    const connection = Promise.withResolvers<Response>();
    const runs = stubRuntime(answer, () => connection.promise);
    renderPanel();
    expect(screen.getByText("● connecting")).toBeInTheDocument();
    connection.resolve(info());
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

  it.each([
    ["a search that cannot be loaded", "show_places", { search_id: "s1" }, /could not be updated/],
    ["a place the page does not have", "open_place", { place_id: "gone" }, /not on the board/],
  ])("tells the agent about %s and leaves the board alone", async (_, name, args, told) => {
    const runs = stubRuntime((run) =>
      toolResults(run).length ? answer(run) : callTool(run, name, args),
    );
    const { onShowPlaces, onOpenPlace } = renderPanel(["koya"]);
    await ask("ramen");
    expect(await screen.findByText("You asked: ramen")).toBeInTheDocument();
    expect(toolResults(runs[1])).toEqual([expect.stringMatching(told)]);
    expect(onShowPlaces).not.toHaveBeenCalled();
    expect(onOpenPlace).not.toHaveBeenCalled();
    expect(screen.queryByText(ERROR_LINE)).toBeNull();
  });
});
