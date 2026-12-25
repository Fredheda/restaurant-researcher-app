import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import Page from "./page";
import { PLACES } from "./fixtures/places";

vi.mock("./chat-panel", () => ({ ChatPanel: () => null }));

describe("Page shell", () => {
  it("opens with a search prompt and no demo cards when nothing is saved", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ places: [] })));
    render(<Page />);
    const header = within(screen.getByRole("banner"));
    expect(header.getByText("Tonight")).toBeInTheDocument();
    expect(header.getByText("from Canary Wharf")).toBeInTheDocument();
    expect(await screen.findByText(/search for a place above/i)).toBeInTheDocument();
    expect(screen.queryAllByTestId(/^card-/)).toEqual([]);
  });

  it("shows the search results and keeps them on an error", async () => {
    const found = { ...PLACES[2], id: "found-one", name: "Found One" };
    const answers = [
      Response.json({ id: "s1", query: "q", places: [found] }),
      Response.json({ error: "x" }, { status: 502 }),
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn((input: RequestInfo | URL) =>
        Promise.resolve(
          String(input) === "/api/searches"
            ? answers.shift()!
            : Response.json({ places: [], visits: [] }),
        ),
      ),
    );
    render(<Page />);
    await userEvent.type(screen.getByLabelText("Search places"), "ramen{Enter}");
    expect(await screen.findByTestId("card-found-one")).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Search places"), "x{Enter}");
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByTestId("card-found-one")).toBeInTheDocument();
  });
});
