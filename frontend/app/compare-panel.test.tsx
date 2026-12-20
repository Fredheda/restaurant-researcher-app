import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { ComparePanel } from "./compare-panel";
import { PLACES } from "./fixtures/places";

const two = PLACES.slice(0, 2);

describe("ComparePanel", () => {
  it("shows a dash for values a search result does not have yet", () => {
    const bare = {
      ...two[0],
      tasteFit: undefined,
      journey: undefined,
      priceTier: null,
      overview: { ...two[0].overview, rating: null },
    };
    render(<ComparePanel places={[bare, two[1]]} onClose={vi.fn()} />);
    expect(screen.getAllByText("–")).toHaveLength(4);
    expect(screen.queryByText(/null|undefined|NaN/)).not.toBeInTheDocument();
  });

  it("names Google Maps once when a compared place is from Google", () => {
    render(<ComparePanel places={[{ ...two[0], source: "google" }, two[1]]} onClose={vi.fn()} />);
    expect(screen.getAllByText("Google Maps")).toHaveLength(1);
  });
});
