import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { Board } from "./board";

const tabProps = {
  savedPlaces: [],
  savedStatus: "loaded" as const,
  onRetry: vi.fn(),
  tab: "results" as const,
  onTab: vi.fn(),
  onToggleSave: vi.fn(),
};

describe("Board", () => {
  it("prompts for a search before one has run, and says so when it found nothing", () => {
    const props = { ...tabProps, selectedIds: [], onToggleSelect: vi.fn(), onOpen: vi.fn(), onCompare: vi.fn() };
    const { rerender } = render(<Board {...props} places={null} />);
    expect(
      screen.getByText("Search for a place above. Tap Save to keep it on Want to try."),
    ).toBeInTheDocument();
    rerender(<Board {...props} places={[]} />);
    expect(screen.getByText("No places found. Try another search.")).toBeInTheDocument();
  });
});
