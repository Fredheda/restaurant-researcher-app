import { describe, expect, it } from "vitest";
import { applyToggle } from "./bookmarks";
import { PLACES } from "./fixtures/places";

const [a, b, c] = PLACES;

describe("applyToggle", () => {
  it("puts a newly saved place first and never twice", () => {
    expect(applyToggle([a, b], c, true).map((p) => p.id)).toEqual([c.id, a.id, b.id]);
    expect(applyToggle([a, b], b, true).map((p) => p.id)).toEqual([b.id, a.id]);
  });
});
