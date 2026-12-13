import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Board } from "./board";
import { PLACES } from "./fixtures/places";

const two = PLACES.slice(0, 2);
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

  it("renders one card per place and no compare button with < 2 selected", () => {
    render(
      <Board {...tabProps} places={two} selectedIds={[two[0].id]} onToggleSelect={vi.fn()} onOpen={vi.fn()} onCompare={vi.fn()} />
    );
    expect(screen.getByTestId(`card-${two[0].id}`)).toBeInTheDocument();
    expect(screen.getByTestId(`card-${two[1].id}`)).toBeInTheDocument();
    expect(screen.queryByText(/compare 2 selected/i)).not.toBeInTheDocument();
  });

  it("shows a compare button with >= 2 selected and calls onCompare", async () => {
    const onCompare = vi.fn();
    render(
      <Board
        {...tabProps}
        places={two}
        selectedIds={two.map((p) => p.id)}
        onToggleSelect={vi.fn()}
        onOpen={vi.fn()}
        onCompare={onCompare}
      />
    );
    const button = screen.getByText(/compare 2 selected/i);
    await userEvent.click(button);
    expect(onCompare).toHaveBeenCalled();
  });
});
