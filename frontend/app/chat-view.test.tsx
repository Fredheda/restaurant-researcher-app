import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ChatView, SUGGESTIONS } from "./chat-view";
import type { ChatItem } from "./chat-model";

function view(over: Partial<Parameters<typeof ChatView>[0]> = {}) {
  const props = {
    items: [] as ChatItem[],
    ready: true,
    running: false,
    activeTool: null,
    error: null,
    onSend: vi.fn(),
    ...over,
  };
  render(<ChatView {...props} />);
  return props;
}

describe("ChatView", () => {
  it("shows the empty state with three suggestions; a chip sends its prompt", async () => {
    const { onSend } = view();
    expect(screen.getByText("What can I do?")).toBeInTheDocument();
    const chips = screen.getAllByRole("button", { name: /^Ask: / });
    expect(chips).toHaveLength(3);
    await userEvent.click(chips[0]);
    expect(onSend).toHaveBeenCalledWith(SUGGESTIONS[0]);
  });

  it("disables send for an empty or blank input", async () => {
    const { onSend } = view();
    const send = screen.getByRole("button", { name: "Send" });
    expect(send).toBeDisabled();
    await userEvent.type(screen.getByPlaceholderText("Ask about a place…"), "   ");
    expect(send).toBeDisabled();
    await userEvent.keyboard("{Enter}");
    expect(onSend).not.toHaveBeenCalled();
  });

  it("sends on click and on Enter, trimmed, and clears the input", async () => {
    const { onSend } = view();
    const input = screen.getByPlaceholderText("Ask about a place…");
    await userEvent.type(input, " ramen ");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(onSend).toHaveBeenLastCalledWith("ramen");
    expect(input).toHaveValue("");
    await userEvent.type(input, "negroni{Enter}");
    expect(onSend).toHaveBeenLastCalledWith("negroni");
    expect(input).toHaveValue("");
  });

  it("does not send while a run is in progress, and disables the chips", async () => {
    const { onSend } = view({ running: true });
    await userEvent.type(screen.getByPlaceholderText("Ask about a place…"), "x{Enter}");
    expect(onSend).not.toHaveBeenCalled();
    for (const chip of screen.getAllByRole("button", { name: /^Ask: / })) {
      expect(chip).toBeDisabled();
    }
  });

  it("does not send before the agent is connected, and keeps what was typed", async () => {
    const { onSend } = view({ ready: false });
    const input = screen.getByPlaceholderText("Ask about a place…");
    await userEvent.type(input, "ramen{Enter}");
    expect(onSend).not.toHaveBeenCalled();
    expect(input).toHaveValue("ramen");
    for (const chip of screen.getAllByRole("button", { name: /^Ask: / })) {
      expect(chip).toBeDisabled();
    }
  });
});
