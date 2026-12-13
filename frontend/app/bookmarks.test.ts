import { afterEach, describe, expect, it, vi } from "vitest";
import { applyToggle, fetchBookmarks, mergeTaps, refreshBookmark, setBookmark } from "./bookmarks";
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
