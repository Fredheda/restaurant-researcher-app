import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import Page from "./page";
import { PLACES } from "./fixtures/places";

const found = { ...PLACES[2], id: "found-one", name: "Found One" };
const kept = { ...PLACES[2], id: "kept-one", name: "Kept One" };

type Handler = (url: string, init?: RequestInit) => Response | Promise<Response>;

function stubApi(handler: Handler) {
  const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) =>
    Promise.resolve(handler(String(input), init)),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function bodies(fetchMock: ReturnType<typeof stubApi>, method: string) {
  return fetchMock.mock.calls
    .filter(([, init]) => init?.method === method)
    .map(([, init]) => JSON.parse(String(init?.body)));
}

afterEach(() => vi.unstubAllGlobals());

async function searchFor(text: string) {
  await userEvent.type(screen.getByLabelText("Search places"), `${text}{Enter}`);
}

describe("Page bookmarks", () => {
  it("opens on the saved list when it has places", async () => {
    stubApi((url) =>
      url === "/api/bookmarks" ? Response.json({ places: [kept] }) : Response.json({}, { status: 404 }),
    );
    render(<Page />);
    expect(await screen.findByTestId("card-kept-one")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Want to try (1)" })).toHaveAttribute("aria-selected", "true");
  });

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

  it("saves a result with one tap, counts it, and keeps it across a new search", async () => {
    const fetchMock = stubApi((url, init) => {
      if (url === "/api/bookmarks" && init?.method === "POST") {
        return Response.json({ placeId: "found-one", saved: true });
      }
      if (url === "/api/bookmarks") return Response.json({ places: [] });
      return Response.json({ id: "s1", query: "q", places: [found] });
    });
    render(<Page />);
    await searchFor("ramen");
    await userEvent.click(
      within(await screen.findByTestId("card-found-one")).getAllByRole("button")[0],
    );
    expect(screen.queryByRole("button", { name: "Refresh" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    const button = await screen.findByRole("button", { name: "Save Found One to Want to try" });
    await userEvent.click(button);
    expect(await screen.findByRole("tab", { name: "Want to try (1)" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save Found One to Want to try" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(bodies(fetchMock, "POST").filter((b) => "placeId" in b)).toEqual([
      { placeId: "found-one", saved: true },
    ]);
    await userEvent.click(screen.getByRole("tab", { name: "Want to try (1)" }));
    expect(screen.getByTestId("card-found-one")).toBeInTheDocument();
  });

  it("removes a place from the list on the list itself", async () => {
    const fetchMock = stubApi((url, init) => {
      if (url === "/api/bookmarks" && init?.method === "POST") {
        return Response.json({ placeId: "kept-one", saved: false });
      }
      return Response.json({ places: [kept] });
    });
    render(<Page />);
    await screen.findByTestId("card-kept-one");
    await userEvent.click(screen.getByRole("button", { name: "Save Kept One to Want to try" }));
    expect(await screen.findByRole("tab", { name: "Want to try (0)" })).toBeInTheDocument();
    expect(screen.queryByTestId("card-kept-one")).toBeNull();
    expect(screen.getByText(/nothing saved yet/i)).toBeInTheDocument();
    expect(bodies(fetchMock, "POST")).toEqual([{ placeId: "kept-one", saved: false }]);
  });

  it("undoes a save the api refuses and says so", async () => {
    stubApi((url, init) => {
      if (url === "/api/bookmarks" && init?.method === "POST") {
        return Response.json({ error: "unknown place" }, { status: 404 });
      }
      if (url === "/api/bookmarks") return Response.json({ places: [] });
      return Response.json({ id: "s1", query: "q", places: [found] });
    });
    render(<Page />);
    await searchFor("ramen");
    await userEvent.click(await screen.findByRole("button", { name: "Save Found One to Want to try" }));
    expect(await screen.findByTestId("save-error")).toHaveTextContent(
      "Could not update Want to try. Try again.",
    );
    expect(screen.getByRole("tab", { name: "Want to try (0)" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save Found One to Want to try" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("puts a place back where it was when removing it fails", async () => {
    const a = { ...PLACES[2], id: "a", name: "Aaa" };
    const b = { ...PLACES[2], id: "b", name: "Bbb" };
    stubApi((url, init) =>
      url === "/api/bookmarks" && init?.method === "POST"
        ? Response.json({ error: "bookmarks unavailable" }, { status: 503 })
        : Response.json({ places: [a, b] }),
    );
    render(<Page />);
    await userEvent.click(await screen.findByRole("tab", { name: "Want to try (2)" }));
    await userEvent.click(screen.getByRole("button", { name: "Save Aaa to Want to try" }));
    await screen.findByTestId("save-error");
    const ids = screen.getAllByTestId(/^card-/).map((el) => el.getAttribute("data-testid"));
    expect(ids).toEqual(["card-a", "card-b"]);
  });

  it("opens a saved place's detail view and saves from there", async () => {
    const fetchMock = stubApi((url, init) =>
      url === "/api/bookmarks" && init?.method === "POST"
        ? Response.json({ placeId: "kept-one", saved: false })
        : Response.json({ places: [kept] }),
    );
    render(<Page />);
    await userEvent.click(await screen.findByRole("tab", { name: "Want to try (1)" }));
    await userEvent.click(screen.getByRole("button", { name: /^Kept One/ }));
    const overlay = await screen.findByTestId("detail-overlay");
    await userEvent.click(
      overlay.querySelector('button[aria-pressed="true"]') as HTMLButtonElement,
    );
    await waitFor(() => expect(bodies(fetchMock, "POST")).toHaveLength(1));
    expect(bodies(fetchMock, "POST")[0]).toEqual({ placeId: "kept-one", saved: false });
  });

  it("goes back to the results when a search answers while the saved tab is open", async () => {
    stubApi((url) =>
      url === "/api/bookmarks"
        ? Response.json({ places: [kept] })
        : Response.json({ id: "s1", query: "q", places: [found] }),
    );
    render(<Page />);
    await userEvent.click(await screen.findByRole("tab", { name: "Want to try (1)" }));
    await searchFor("ramen");
    expect(await screen.findByTestId("card-found-one")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Results" })).toHaveAttribute("aria-selected", "true");
  });

  it("says the saved list could not be loaded, never shows it as empty, and loads it on retry", async () => {
    let attempts = 0;
    stubApi(() => {
      attempts += 1;
      return attempts === 1 ? Response.json({}, { status: 500 }) : Response.json({ places: [kept] });
    });
    render(<Page />);
    await userEvent.click(await screen.findByRole("tab", { name: "Want to try" }));
    expect(await screen.findByText("Could not load your saved places.")).toBeInTheDocument();
    expect(screen.queryByText(/nothing saved yet/i)).toBeNull();
    expect(screen.queryByRole("tab", { name: /\(0\)/ })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("tab", { name: "Want to try (1)" })).toBeInTheDocument();
    expect(screen.getByTestId("card-kept-one")).toBeInTheDocument();
    expect(screen.queryByText("Could not load your saved places.")).toBeNull();
  });

  it("keeps a save tapped before the list arrived", async () => {
    let release: (response: Response) => void = () => undefined;
    const late = new Promise<Response>((resolve) => (release = resolve));
    stubApi((url, init) => {
      if (url === "/api/bookmarks" && init?.method === "POST") {
        return Response.json({ placeId: "found-one", saved: true });
      }
      if (url === "/api/bookmarks") return late;
      return Response.json({ id: "s1", query: "q", places: [found] });
    });
    render(<Page />);
    await searchFor("ramen");
    await userEvent.click(await screen.findByRole("button", { name: "Save Found One to Want to try" }));
    release(Response.json({ places: [kept] }));
    await userEvent.click(await screen.findByRole("tab", { name: "Want to try (2)" }));
    const ids = screen.getAllByTestId(/^card-/).map((el) => el.getAttribute("data-testid"));
    expect(ids).toEqual(["card-found-one", "card-kept-one"]);
  });

  it("ignores a second tap on a place while its request is still pending", async () => {
    let release: (response: Response) => void = () => undefined;
    const slow = new Promise<Response>((resolve) => (release = resolve));
    const fetchMock = stubApi((url, init) => {
      if (url === "/api/bookmarks" && init?.method === "POST") return slow;
      if (url === "/api/bookmarks") return Response.json({ places: [] });
      return Response.json({ id: "s1", query: "q", places: [found] });
    });
    render(<Page />);
    await searchFor("ramen");
    const button = await screen.findByRole("button", { name: "Save Found One to Want to try" });
    await userEvent.click(button);
    await userEvent.click(button);
    const bookmarkBodies = () => bodies(fetchMock, "POST").filter((b) => "placeId" in b);
    expect(bookmarkBodies()).toEqual([{ placeId: "found-one", saved: true }]);
    await act(async () => release(Response.json({ placeId: "found-one", saved: true })));
    await userEvent.click(screen.getByRole("button", { name: "Save Found One to Want to try" }));
    await waitFor(() => expect(bookmarkBodies()).toHaveLength(2));
    expect(bookmarkBodies()[1]).toEqual({ placeId: "found-one", saved: false });
  });

  it("shows the failed load on the first view, never the empty prompt", async () => {
    stubApi(() => Response.json({}, { status: 500 }));
    render(<Page />);
    expect(await screen.findByText("Could not load your saved places.")).toBeInTheDocument();
    expect(screen.queryByText(/search for a place above/i)).toBeNull();
  });

  describe("while the database wakes", () => {
    beforeEach(() => void vi.useFakeTimers());
    afterEach(() => void vi.useRealTimers());

    const WAKING = "Waking up your saved places…";
    const asleep = () => Response.json({}, { status: 503 });
    const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

    it("says so in the line screen readers follow, then shows the list without a click", async () => {
      let awake = false;
      stubApi(() => (awake ? Response.json({ places: [kept] }) : asleep()));
      render(<Page />);
      const line = screen.getByRole("status");
      expect(line).toHaveTextContent("Loading your saved places…");
      await pass(0);
      expect(line).toHaveTextContent(WAKING);
      awake = true;
      await pass(3_000);
      expect(screen.getByTestId("card-kept-one")).toBeInTheDocument();
      expect(screen.queryByText(WAKING)).toBeNull();
    });

    it("shows the error after 90 seconds, and Try again starts a new round", async () => {
      const fetchMock = stubApi(asleep);
      render(<Page />);
      await pass(80_000);
      expect(screen.getByText(WAKING)).toBeInTheDocument();
      await pass(10_000);
      expect(screen.getByText("Could not load your saved places.")).toBeInTheDocument();
      const calls = fetchMock.mock.calls.length;
      await pass(30_000);
      expect(fetchMock).toHaveBeenCalledTimes(calls);
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      await pass(80_000);
      expect(screen.getByText(WAKING)).toBeInTheDocument();
    });

    it("keeps a save tapped while waiting", async () => {
      let awake = false;
      stubApi((url, init) => {
        if (url === "/api/searches") return Response.json({ id: "s1", query: "q", places: [found] });
        if (init?.method === "POST") return Response.json({ placeId: "found-one", saved: true });
        return awake ? Response.json({ places: [kept] }) : asleep();
      });
      render(<Page />);
      await pass(0);
      const input = screen.getByLabelText("Search places");
      fireEvent.change(input, { target: { value: "ramen" } });
      fireEvent.submit(input.closest("form") as HTMLFormElement);
      await pass(0);
      fireEvent.click(screen.getByRole("button", { name: "Save Found One to Want to try" }));
      awake = true;
      await pass(3_000);
      fireEvent.click(screen.getByRole("tab", { name: "Want to try (2)" }));
      expect(screen.getByTestId("card-found-one")).toBeInTheDocument();
      expect(screen.getByTestId("card-kept-one")).toBeInTheDocument();
    });

    it("stops loading when the page is left", async () => {
      const fetchMock = stubApi(asleep);
      const { unmount } = render(<Page />);
      await pass(3_000);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      unmount();
      await pass(30_000);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
  });

  const older = {
    ...kept,
    whyThis: "Near the river.",
    updatedAt: "2026-01-05T12:00:00+00:00",
    source: "google" as const,
    photo: "https://example.com/p.jpg",
    photoCredit: { author: "Ann Author", authorUrl: null, mapsUrl: null },
  };
  const fresh = {
    ...kept,
    whyThis: undefined,
    updatedAt: "2026-12-13T12:00:00+00:00",
    overview: { ...kept.overview, address: "2 New Street" },
  };

  async function openCard(id: string) {
    await userEvent.click(within(await screen.findByTestId(`card-${id}`)).getAllByRole("button")[0]);
    return within(screen.getByTestId("detail-overlay"));
  }

  it("names Google Maps on the rating sheet of a place from Google", async () => {
    stubApi(() => Response.json({ places: [older] }));
    render(<Page />);
    const overlay = await openCard("kept-one");
    await userEvent.click(overlay.getByRole("button", { name: "Rate this visit" }));
    expect(within(screen.getByRole("dialog")).getByText("Google Maps")).toBeInTheDocument();
  });

  it("refreshes a saved place in the open view and on the list", async () => {
    stubApi((url) =>
      url === "/api/bookmarks/refresh" ? Response.json({ place: fresh }) : Response.json({ places: [older] }),
    );
    render(<Page />);
    const overlay = await openCard("kept-one");
    expect(overlay.getByText("Updated 5 Jan 2026")).toBeInTheDocument();
    await userEvent.click(overlay.getByRole("button", { name: "Refresh" }));
    expect(await overlay.findByText("Updated 13 Dec 2026")).toBeInTheDocument();
    expect(overlay.getByText("2 New Street")).toBeInTheDocument();
    expect(screen.getAllByText("Near the river.").length).toBeGreaterThan(0);
    await userEvent.click(overlay.getByRole("button", { name: "Close" }));
    expect((await openCard("kept-one")).getByText("2 New Street")).toBeInTheDocument();
    expect(screen.queryByText(/Ann Author/)).toBeNull();
  });

  it("keeps the photo and its credit when the photo lookup failed", async () => {
    stubApi((url) =>
      url === "/api/bookmarks/refresh"
        ? Response.json({ place: { ...fresh, photo: undefined, photoUnavailable: true } })
        : Response.json({ places: [older] }),
    );
    render(<Page />);
    const overlay = await openCard("kept-one");
    await userEvent.click(overlay.getByRole("button", { name: "Refresh" }));
    expect(await overlay.findByText("Updated 13 Dec 2026")).toBeInTheDocument();
    const card = screen.getByTestId("card-kept-one");
    expect(within(card).getByText(/Ann Author/)).toBeInTheDocument();
    expect(card.innerHTML).toContain("https://example.com/p.jpg");
  });

  it("allows no second call by closing and reopening, and still reports the failure", async () => {
    let answer: (response: Response) => void = () => undefined;
    const fetchMock = stubApi((url) =>
      url === "/api/bookmarks/refresh"
        ? new Promise<Response>((resolve) => (answer = resolve))
        : Response.json({ places: [older] }),
    );
    render(<Page />);
    const first = await openCard("kept-one");
    await userEvent.click(first.getByRole("button", { name: "Refresh" }));
    await userEvent.click(first.getByRole("button", { name: "Close" }));
    const again = await openCard("kept-one");
    expect(again.getByRole("button", { name: "Refreshing…" })).toBeDisabled();
    expect(bodies(fetchMock, "POST")).toHaveLength(1);
    await act(async () => answer(Response.json({}, { status: 503 })));
    expect(again.getByRole("alert")).toHaveTextContent("Could not refresh Kept One. Try again.");
    expect(again.getByRole("button", { name: "Refresh" })).toBeEnabled();
  });

  it("does not bring back a place removed while it was refreshing", async () => {
    let answer: (response: Response) => void = () => undefined;
    stubApi((url, init) => {
      if (url === "/api/bookmarks/refresh") return new Promise<Response>((resolve) => (answer = resolve));
      if (init?.method === "POST") return Response.json({ placeId: "kept-one", saved: false });
      return Response.json({ places: [older] });
    });
    render(<Page />);
    const overlay = await openCard("kept-one");
    await userEvent.click(overlay.getByRole("button", { name: "Refresh" }));
    await userEvent.click(overlay.getByRole("button", { name: "Save Kept One to Want to try" }));
    await act(async () => answer(Response.json({ place: fresh })));
    expect(screen.getByRole("tab", { name: "Want to try (0)" })).toBeInTheDocument();
    expect(screen.queryByTestId("card-kept-one")).toBeNull();
  });
});
