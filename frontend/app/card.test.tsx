import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { Card } from "./card";
import { PLACES } from "./fixtures/places";

const fogo = PLACES.find((p) => p.id === "fogo-de-chao-bishopsgate")!;

describe("Card", () => {
  it("shows the rating badge, hygiene badge, why-this line and the route footer", () => {
    render(<Card place={fogo} selected={false} onToggleSelect={vi.fn()} onOpen={vi.fn()} />);
    expect(screen.getByText("★ 4.2 · 126")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Food hygiene rating 5 out of 5" })).toBeInTheDocument();
    expect(screen.getByText(/First rodizio on your list/)).toBeInTheDocument();
    expect(screen.getByText("Elizabeth line → Liverpool Street · 22 min")).toBeInTheDocument();
    expect(screen.getByText("Fit 7.5")).toBeInTheDocument();
  });

  it("renders a search result with no fit, route, menu, rating or price", () => {
    const bare = {
      ...fogo,
      priceTier: null,
      whyThis: undefined,
      tasteFit: undefined,
      journey: undefined,
      menu: undefined,
      overview: { ...fogo.overview, rating: null, reviewCount: null, openStatus: "" },
    };
    render(<Card place={bare} selected={false} onToggleSelect={vi.fn()} onOpen={vi.fn()} />);
    expect(screen.getByText("Fogo de Chão")).toBeInTheDocument();
    expect(screen.queryByText(/^Fit /)).not.toBeInTheDocument();
    expect(screen.queryByText(/min$/)).not.toBeInTheDocument();
    expect(screen.queryByText(/★/)).not.toBeInTheDocument();
    expect(screen.queryByText("££££")).not.toBeInTheDocument();
    expect(screen.queryByText(/null|undefined|NaN/)).not.toBeInTheDocument();
  });

  it("credits the photo author and Google Maps, with links outside the open button", () => {
    const found = {
      ...fogo,
      source: "google" as const,
      photo: "https://example.com/p.jpg",
      photoCredit: {
        author: "Ann Author",
        authorUrl: "https://maps.google.com/maps/contrib/1",
        mapsUrl: "https://maps.google.com/p/1",
      },
    };
    render(<Card place={found} selected={false} onToggleSelect={vi.fn()} onOpen={vi.fn()} />);
    const author = screen.getByRole("link", { name: "Ann Author" });
    expect(author).toHaveAttribute("href", found.photoCredit.authorUrl);
    expect(author.closest("button")).toBeNull();
    expect(screen.getByRole("link", { name: "Google Maps" })).toHaveAttribute("href", found.photoCredit.mapsUrl);
    expect(screen.getByText("Google Maps")).toHaveAttribute("translate", "no");
  });

  it("names Google Maps alone without an author, and not at all for a demo place", () => {
    const { rerender } = render(
      <Card place={{ ...fogo, source: "google" }} selected={false} onToggleSelect={vi.fn()} onOpen={vi.fn()} />
    );
    expect(screen.getByText("Google Maps").closest("p")).toHaveTextContent(/^Google Maps$/);
    rerender(<Card place={fogo} selected={false} onToggleSelect={vi.fn()} onOpen={vi.fn()} />);
    expect(screen.queryByText("Google Maps")).not.toBeInTheDocument();
  });
});
