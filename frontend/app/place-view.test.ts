import { describe, expect, it } from "vitest";
import { photoStyle, ratingBadge } from "./place-view";

describe("photoStyle", () => {
  it("ignores non-https and malformed urls and encodes characters that could break out of url()", () => {
    const gradient = photoStyle({ id: "a" });
    expect(photoStyle({ id: "a", photo: "http://example.test/p.jpg" })).toEqual(gradient);
    expect(photoStyle({ id: "a", photo: "javascript:alert(1)" })).toEqual(gradient);
    expect(photoStyle({ id: "a", photo: "not a url" })).toEqual(gradient);
    const tricky = photoStyle({ id: "a", photo: 'https://example.test/a")b;c' });
    expect(tricky.backgroundImage).toBe('url("https://example.test/a%22%29b;c")');
  });
});

describe("ratingBadge", () => {
  it("shows rating and count, rating alone, or nothing", () => {
    expect(ratingBadge({ rating: 4.2, reviewCount: 2140 })).toBe("★ 4.2 · 2.1k");
    expect(ratingBadge({ rating: 4.2, reviewCount: null })).toBe("★ 4.2");
    expect(ratingBadge({ rating: null, reviewCount: 10 })).toBeNull();
  });
});
