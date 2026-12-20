import { describe, expect, it } from "vitest";
import { layoutRoute, routeLabels } from "./route-layout";
import type { RouteLabel } from "./route-layout";
import { PLACES } from "./fixtures/places";

const HEIGHT = 120;
const WIDTHS = [320, 640];

function intersects(a: RouteLabel["box"], b: RouteLabel["box"]): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

describe("routeLabels", () => {
  it("has no overlapping labels for any fixture journey at phone and desktop widths", () => {
    for (const place of PLACES) {
      for (const width of WIDTHS) {
        const box = { width, height: HEIGHT };
        const { points } = layoutRoute(place.journey.legs, box);
        const labels = routeLabels(place.journey.legs, points, "Canary Wharf", place.name, box);
        const all = [...labels.legs, ...labels.stops];
        expect(all.length).toBeGreaterThan(0);
        for (let i = 0; i < all.length; i++) {
          const b = all[i].box;
          expect(b.left).toBeGreaterThanOrEqual(0);
          expect(b.right).toBeLessThanOrEqual(width);
          expect(b.top).toBeGreaterThanOrEqual(0);
          expect(b.bottom).toBeLessThanOrEqual(HEIGHT);
          for (let j = i + 1; j < all.length; j++) {
            expect(
              intersects(b, all[j].box),
              `${place.name} @${width}: "${all[i].lines.join(" ")}" vs "${all[j].lines.join(" ")}"`
            ).toBe(false);
          }
        }
      }
    }
  });
});
