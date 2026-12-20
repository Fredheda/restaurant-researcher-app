import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import Page from "./page";
import { PLACES } from "./fixtures/places";
import type { PlaceResult } from "./types";
import { localDay, type Visit } from "./visits";

const google = (id: string, name: string): PlaceResult => ({
  ...PLACES[2],
  id,
  name,
  source: "google",
  updatedAt: "2026-01-05T12:00:00+00:00",
});
const koya = google("koya", "Koya");
const kiln = google("kiln", "Kiln");
const swift = google("swift", "Swift");

const visit = (id: string, placeId: string, visitedOn: string, more: Partial<Visit> = {}): Visit => ({
  id,
  placeId,
  visitedOn,
  restaurant: null,
  vibe: null,
  staff: null,
  service: null,
  note: null,
  items: [],
  ...more,
});

type Answer = Response | Promise<Response>;

/** An api that stores visits; `override` answers first when it returns something. */
function stubApi({
  saved = [],
  visits = [],
  rated = [],
  results = [],
  override = () => undefined,
}: {
  saved?: PlaceResult[];
  visits?: Visit[];
  rated?: PlaceResult[];
  results?: PlaceResult[];
  override?: (call: string, body: { isNew?: boolean; visit: Visit }) => Answer | undefined;
} = {}) {
  const calls: { call: string; body: never }[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const call = `${init?.method ?? "GET"} ${String(input).replace("/api/", "")}`;
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ call, body: body as never });
    const answer = override(call, body);
    if (answer) {
      return new Promise<Response>((resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        void Promise.resolve(answer).then(resolve);
      });
    }
    switch (call) {
      case "GET bookmarks":
        return Response.json({ places: saved });
      case "GET visits":
        return Response.json({ visits });
      case "GET visits/places":
        return Response.json({ places: rated });
      case "POST visits":
        return Response.json({ visit: body.visit });
      case "POST visits/delete":
        return Response.json({ id: body.id });
      case "POST searches":
        return Response.json({ id: "s1", query: "q", places: results });
      default:
        return Response.json({});
    }
  });
  return {
    count: (call: string) => calls.filter((c) => c.call === call).length,
    bodies: <T = { isNew: boolean; visit: Visit }>(call: string) =>
      calls.filter((c) => c.call === call).map((c) => c.body as T),
  };
}

const tab = (name: string | RegExp) => screen.getByRole("tab", { name });
const cardIds = () =>
  screen.queryAllByTestId(/^card-/).map((el) => el.getAttribute("data-testid")!.slice(5));
const card = (id: string) => within(screen.getByTestId(`card-${id}`));
const openCard = (id: string) => userEvent.click(card(id).getAllByRole("button")[0]);
const overlay = () => within(screen.getByTestId("detail-overlay"));
const press = (name: string | RegExp) => userEvent.click(screen.getByRole("button", { name }));

const silence = new Promise<Response>(() => undefined);

afterEach(() => vi.unstubAllGlobals());

describe("days", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("uses the person's own day, on both sides of UTC", () => {
    vi.stubEnv("TZ", "Pacific/Kiritimati");
    expect(localDay(new Date("2026-12-18T23:30:00Z"))).toBe("2026-12-19");
    vi.stubEnv("TZ", "America/Los_Angeles");
    expect(localDay(new Date("2026-01-01T03:00:00Z"))).toBe("2025-12-31");
  });
});

describe("Been tab and the stars on the cards", () => {
  it("counts places, shows the latest stars given, and loads the cards only when opened", async () => {
    const api = stubApi({
      saved: [koya, swift],
      visits: [
        visit("v3", "koya", "2026-12-14"),
        visit("v2", "kiln", "2026-12-05"),
        visit("v1", "koya", "2026-11-02", { restaurant: 4 }),
      ],
      rated: [kiln, koya],
    });
    render(<Page />);
    await screen.findByRole("tab", { name: "Been (2)" });
    expect(card("koya").getByTestId("you-line")).toHaveTextContent("You★★★★☆2 visits, last 14 Dec 2026");
    expect(card("koya").getByRole("button", { name: "Rate another visit to Koya" })).toBeInTheDocument();
    expect(card("swift").queryByTestId("you-line")).toBeNull();
    expect(card("swift").getByRole("button", { name: "Rate a visit to Swift" })).toBeInTheDocument();
    expect(api.count("GET visits/places")).toBe(0);

    await userEvent.click(tab("Been (2)"));
    await screen.findByTestId("card-kiln");
    expect(cardIds()).toEqual(["koya", "kiln"]);
    expect(card("kiln").getByTestId("you-line")).toHaveTextContent("Youno stars yet1 visit, last 5 Dec 2026");
    await userEvent.click(tab("Results"));
    await userEvent.click(tab("Been (2)"));
    expect(api.count("GET visits/places")).toBe(1);
  });

  it("shows no count and no You line when the visits did not load, and loads them on retry", async () => {
    let broken = true;
    stubApi({
      saved: [koya],
      visits: [visit("v1", "koya", "2026-12-14")],
      rated: [koya],
      override: (call) =>
        call === "GET visits" && broken ? Response.json({}, { status: 500 }) : undefined,
    });
    render(<Page />);
    await screen.findByTestId("card-koya");
    expect(card("koya").queryByTestId("you-line")).toBeNull();
    await userEvent.click(tab("Been"));
    expect(await screen.findByText("Could not load your visits.")).toBeInTheDocument();
    broken = false;
    await press("Try again");
    expect(await screen.findByRole("tab", { name: "Been (1)" })).toBeInTheDocument();
    expect(await screen.findByTestId("card-koya")).toBeInTheDocument();
  });

  it("reorders after an edit, keeps the place open after its last visit is deleted", async () => {
    stubApi({
      visits: [visit("v2", "koya", "2026-12-14"), visit("v1", "kiln", "2026-12-05")],
      rated: [koya, kiln],
    });
    render(<Page />);
    await userEvent.click(await screen.findByRole("tab", { name: "Been (2)" }));
    await screen.findByTestId("card-koya");
    await openCard("koya");
    await press("Edit visit on 14 Dec 2026");
    fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2026-11-01" } });
    await press("Save visit");
    expect(await overlay().findByText("1 Nov 2026")).toBeInTheDocument();
    expect(cardIds()).toEqual(["kiln", "koya"]);

    await press("Delete visit on 1 Nov 2026");
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
    await press("Delete");
    expect(await overlay().findByText("No visits yet.")).toBeInTheDocument();
    expect(screen.getByTestId("detail-overlay")).toHaveFocus();
    expect(cardIds()).toEqual(["kiln"]);
    expect(tab("Been (1)")).toBeInTheDocument();
  });

  it("refreshes a place that is rated but no longer saved", async () => {
    stubApi({
      visits: [visit("v1", "koya", "2026-12-14")],
      rated: [koya],
      override: (call) =>
        call === "POST bookmarks/refresh"
          ? Response.json({ place: { ...koya, name: "Koya Soho", updatedAt: "2026-12-13T12:00:00+00:00" } })
          : undefined,
    });
    render(<Page />);
    await userEvent.click(await screen.findByRole("tab", { name: "Been (1)" }));
    await screen.findByTestId("card-koya");
    await openCard("koya");
    await press("Refresh");
    expect(await overlay().findByText("Updated 13 Dec 2026")).toBeInTheDocument();
    expect(card("koya").getByText("Koya Soho")).toBeInTheDocument();
  });
});

describe("saving a visit", () => {
  it("moves the place from Want to try to Been and can keep it on both", async () => {
    const api = stubApi({ saved: [koya] });
    render(<Page />);
    await screen.findByRole("tab", { name: "Been (0)" });
    await press("Rate a visit to Koya");
    await press("Save visit");
    expect(await screen.findByText("Koya moved from Want to try to Been.")).toBeInTheDocument();
    expect(tab("Want to try (0)")).toHaveAttribute("aria-selected", "true");
    expect(tab("Want to try (0)")).toHaveFocus();
    expect(tab("Been (1)")).toBeInTheDocument();
    const [sent] = api.bodies("POST visits");
    expect(sent.isNew).toBe(true);
    expect(sent.visit).toMatchObject({ placeId: "koya", visitedOn: localDay() });

    await press("Keep it there");
    expect(api.bodies<object>("POST bookmarks")).toEqual([{ placeId: "koya", saved: true }]);
    expect(tab("Want to try (1)")).toBeInTheDocument();
    expect(screen.queryByText(/moved from/)).toBeNull();
    await userEvent.click(tab("Been (1)"));
    expect(cardIds()).toEqual(["koya"]);
  });

  it("edits without touching Want to try, and says when the visit is gone", async () => {
    let gone = false;
    const api = stubApi({
      saved: [koya],
      visits: [visit("v1", "koya", "2026-12-14", { note: "Queue" })],
      override: (call) =>
        call === "POST visits" && gone
          ? Response.json({ error: "not found" }, { status: 404 })
          : undefined,
    });
    render(<Page />);
    await screen.findByRole("tab", { name: "Been (1)" });
    await openCard("koya");
    await press("Edit visit on 14 Dec 2026");
    await userEvent.type(screen.getByLabelText(/^Note/), " early");
    await press("Save visit");
    expect(await overlay().findByText("Queue early")).toBeInTheDocument();
    expect(api.bodies("POST visits")[0]).toMatchObject({ isNew: false, visit: { id: "v1" } });
    expect(tab("Want to try (1)")).toBeInTheDocument();

    gone = true;
    await press("Edit visit on 14 Dec 2026");
    await press("Save visit");
    expect(await screen.findByRole("alert")).toHaveTextContent("This visit was deleted.");
    expect(screen.getByLabelText(/^Note/)).toHaveValue("Queue early");
    expect(screen.getByRole("button", { name: "Save visit" })).toBeDisabled();
    expect(tab("Been (0)")).toBeInTheDocument();
  });

  it("rates an open place, also when it was not stored yet on the first try", async () => {
    let known = false;
    const api = stubApi({
      saved: [koya],
      override: (call) =>
        call === "POST visits" && !known
          ? Response.json({ error: "unknown place" }, { status: 404 })
          : undefined,
    });
    render(<Page />);
    await screen.findByTestId("card-koya");
    await openCard("koya");
    await press("Rate a visit");
    await userEvent.type(screen.getByLabelText("Name of dish 1"), "Udon");
    await press("Save visit");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This place is not stored yet. Try again in a moment.",
    );
    known = true;
    await press("Save again");
    expect(await screen.findByRole("tab", { name: "Been (1)" })).toBeInTheDocument();
    const [first, second] = api.bodies("POST visits");
    expect(second).toEqual(first);
    expect(second.visit.items).toEqual([{ kind: "dish", name: "Udon", stars: null }]);
    const modal = screen.getByTestId("detail-overlay").parentElement;
    expect(modal).toContainElement(screen.getByRole("button", { name: "Keep it there" }));
  });

  it("offers no rating on the chat's demo places", async () => {
    stubApi({ results: [PLACES[0]] });
    render(<Page />);
    await userEvent.type(screen.getByLabelText("Search places"), "fogo{Enter}");
    await screen.findByTestId(`card-${PLACES[0].id}`);
    expect(screen.queryByRole("button", { name: /^Rate/ })).toBeNull();
    await openCard(PLACES[0].id);
    expect(screen.getByTestId("detail-overlay")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Rate/ })).toBeNull();
  });
});

describe("while the database wakes", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

  it("says so on Been, then shows the visits without a click", async () => {
    let awake = false;
    stubApi({
      visits: [visit("v1", "koya", "2026-12-14")],
      rated: [koya],
      override: (call) =>
        call.startsWith("GET visits") && !awake ? Response.json({}, { status: 503 }) : undefined,
    });
    render(<Page />);
    await pass(0);
    fireEvent.click(tab("Been"));
    expect(screen.getByRole("status")).toHaveTextContent("Waking up your visits…");
    awake = true;
    await pass(3_000);
    expect(cardIds()).toEqual(["koya"]);
  });

  it("repeats a save answered 503 or 502 with the same id until it is stored", async () => {
    const refusals = [503, 502];
    const api = stubApi({
      saved: [koya],
      override: (call) => {
        const status = call === "POST visits" && refusals.shift();
        return status ? Response.json({}, { status }) : undefined;
      },
    });
    render(<Page />);
    await pass(0);
    click("Rate a visit to Koya");
    click("Save visit");
    await pass(0);
    await pass(6_000);
    expect(screen.queryByRole("dialog")).toBeNull();
    const sent = api.bodies("POST visits");
    expect(sent).toHaveLength(3);
    expect(new Set(sent.map((s) => `${s.visit.id} ${s.isNew}`)).size).toBe(1);
  });

  /** Every way to close `modal`. */
  function tryToClose(modal: HTMLElement, button: string) {
    fireEvent.click(within(modal).getByRole("button", { name: button }));
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.click(modal.parentElement!);
  }

  it("locks the form while a save is not answered, ends that after 90 seconds and keeps the text", async () => {
    let silent = true;
    const api = stubApi({
      saved: [koya],
      override: (call) => (call === "POST visits" && silent ? silence : undefined),
    });
    render(<Page />);
    await pass(0);
    click("Rate a visit to Koya");
    const dish = screen.getByLabelText("Name of dish 1");
    fireEvent.change(dish, { target: { value: "Udon" } });
    const save = screen.getByRole("button", { name: "Save visit" });
    save.focus();
    fireEvent.click(save);
    const form = screen.getByRole("dialog", { name: "Rate Koya" });
    await pass(89_000);
    tryToClose(form, "Close");
    fireEvent.click(save);
    expect(form).toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(dish).toBeDisabled();
    expect(within(form).getByRole("status")).toHaveTextContent("Saving…");
    expect(save).toHaveFocus();
    // A disabled button would lose the focus in a browser; jsdom does not show that.
    expect(save).toBeEnabled();

    await pass(1_000);
    expect(screen.getByRole("alert")).toHaveTextContent("Could not save your visit.");
    expect(within(form).getByRole("status")).toBeEmptyDOMElement();
    expect(dish).toBeEnabled();
    expect(dish).toHaveValue("Udon");
    expect(tab("Want to try (1)")).toBeInTheDocument();

    silent = false;
    click("Save again");
    await pass(0);
    expect(screen.getByText("Koya moved from Want to try to Been.")).toBeInTheDocument();
    const [first, second, ...more] = api.bodies("POST visits");
    expect(second).toEqual(first);
    expect(more).toEqual([]);
  });

  it("locks the delete question the same way, says that it failed and deletes on the next try", async () => {
    let silent = true;
    let refused = false;
    const api = stubApi({
      saved: [koya],
      visits: [visit("v1", "koya", "2026-12-14")],
      override: (call) => {
        if (call !== "POST visits/delete" || !silent) return undefined;
        return refused ? Response.json({}, { status: 401 }) : silence;
      },
    });
    render(<Page />);
    await pass(0);
    fireEvent.click(card("koya").getAllByRole("button")[0]);
    click("Delete visit on 14 Dec 2026");
    click("Delete");
    const question = screen.getByRole("alertdialog");
    await pass(89_000);
    tryToClose(question, "Cancel");
    click("Deleting…");
    expect(question).toBeInTheDocument();
    expect(within(question).getByRole("status")).toHaveTextContent("Deleting…");
    expect(api.count("POST visits/delete")).toBe(1);

    await pass(1_000);
    expect(screen.getByRole("alert")).toHaveTextContent("Could not delete your visit. Try again.");
    expect(tab("Been (1)")).toBeInTheDocument();
    refused = true;
    click("Delete");
    await pass(0);
    expect(screen.getByRole("alert")).toHaveTextContent("Could not delete your visit. Try again.");
    expect(tab("Been (1)")).toBeInTheDocument();
    silent = false;
    click("Delete");
    await pass(0);
    expect(tab("Been (0)")).toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});
