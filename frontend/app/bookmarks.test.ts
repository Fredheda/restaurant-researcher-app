import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyToggle,
  fetchBookmarks,
  loadBookmarks,
  mergeTaps,
  refreshBookmark,
  setBookmark,
} from "./bookmarks";
import { PLACES } from "./fixtures/places";

const [a, b, c] = PLACES;

describe("refreshBookmark", () => {
  it("posts the place id and returns the fresh card", async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ place: a }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await refreshBookmark("p1")).toEqual(a);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/bookmarks/refresh");
    expect(init.method).toBe("POST");
    expect(init.headers["content-type"]).toBe("application/json");
    expect(JSON.parse(init.body)).toEqual({ placeId: "p1" });
  });

  it("rejects on an error status and on a body without a place", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({}, { status: 503 })));
    await expect(refreshBookmark("p1")).rejects.toThrow("503");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({})));
    await expect(refreshBookmark("p1")).rejects.toThrow("bad body");
  });
});

afterEach(() => vi.unstubAllGlobals());

describe("fetchBookmarks", () => {
  it("returns the saved places from the api", async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ places: [a, b] }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await fetchBookmarks()).toEqual([a, b]);
    expect(fetchMock.mock.calls[0][0]).toBe("/api/bookmarks");
  });

  it("rejects on an error status and on a body without places", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({}, { status: 503 })));
    await expect(fetchBookmarks()).rejects.toThrow("503");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ places: "x" })));
    await expect(fetchBookmarks()).rejects.toThrow("bad body");
  });
});

describe("loadBookmarks", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const asleep = () => Response.json({}, { status: 503 });

  function start(fetchMock: ReturnType<typeof vi.fn>) {
    vi.stubGlobal("fetch", fetchMock);
    const controller = new AbortController();
    const onWaking = vi.fn();
    const settled = vi.fn();
    void loadBookmarks(controller.signal, onWaking).then(settled, settled);
    return { controller, onWaking, settled };
  }

  it("loads again 3 seconds after a 503 and returns the list", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(asleep())
      .mockResolvedValue(Response.json({ places: [a] }));
    const { onWaking, settled } = start(fetchMock);
    await vi.advanceTimersByTimeAsync(2_999);
    expect(onWaking).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toHaveBeenCalledWith([a]);
  });

  it("waits for a slow 503 before the next load and gives up within 90 seconds", async () => {
    const fetchMock = vi.fn(
      () => new Promise<Response>((resolve) => setTimeout(() => resolve(asleep()), 20_000)),
    );
    const { settled } = start(fetchMock);
    await vi.advanceTimersByTimeAsync(22_999);
    expect(fetchMock).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(65_000);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2_001);
    expect(settled).toHaveBeenCalledWith(expect.any(Error));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it.each([
    ["401", () => Response.json({}, { status: 401 })],
    ["500", () => Response.json({}, { status: 500 })],
    ["502", () => Response.json({}, { status: 502 })],
    ["a bad body", () => Response.json({ places: "x" })],
    ["no network", () => Promise.reject(new TypeError("Failed to fetch"))],
  ])("fails at once on %s", async (_, answer) => {
    const fetchMock = vi.fn(async () => answer());
    const { onWaking, settled } = start(fetchMock);
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toHaveBeenCalledWith(expect.any(Error));
    expect(onWaking).not.toHaveBeenCalled();
  });
});

describe("setBookmark", () => {
  it("posts the place id and the wanted state as json", async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ placeId: "p1", saved: true }));
    vi.stubGlobal("fetch", fetchMock);
    await setBookmark("p1", true);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/bookmarks");
    expect(init.method).toBe("POST");
    expect(init.headers["content-type"]).toBe("application/json");
    expect(JSON.parse(init.body)).toEqual({ placeId: "p1", saved: true });
  });

  it("rejects when the api refuses", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({}, { status: 404 })));
    await expect(setBookmark("p1", true)).rejects.toThrow("404");
  });
});

describe("mergeTaps", () => {
  it("applies the taps made before the list arrived on top of the list", () => {
    const merged = mergeTaps(
      [a, b],
      [
        { place: c, save: true },
        { place: a, save: false },
      ],
    );
    expect(merged.map((p) => p.id)).toEqual([c.id, b.id]);
  });

  it("returns the list as it is when nothing was tapped", () => {
    expect(mergeTaps([a, b], [])).toEqual([a, b]);
  });
});

describe("applyToggle", () => {
  it("puts a newly saved place first and never twice", () => {
    expect(applyToggle([a, b], c, true).map((p) => p.id)).toEqual([c.id, a.id, b.id]);
    expect(applyToggle([a, b], b, true).map((p) => p.id)).toEqual([b.id, a.id]);
  });

  it("removes an unsaved place and ignores one that is not there", () => {
    expect(applyToggle([a, b], a, false)).toEqual([b]);
    expect(applyToggle([a], c, false)).toEqual([a]);
  });

  it("puts a place back at its old position, clamped to the list", () => {
    expect(applyToggle([a, c], b, true, 1).map((p) => p.id)).toEqual([a.id, b.id, c.id]);
    expect(applyToggle([a], b, true, 9).map((p) => p.id)).toEqual([a.id, b.id]);
    expect(applyToggle([a], b, true, -3).map((p) => p.id)).toEqual([b.id, a.id]);
  });
});
