import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Board } from "./board";
import { PLACES } from "./fixtures/places";

const [fogo, sabor, padella] = PLACES;

function board(overrides: Partial<Parameters<typeof Board>[0]> = {}) {
  return (
    <Board
      places={[fogo]}
      savedPlaces={[sabor, padella]}
      savedStatus="loaded"
      onRetry={vi.fn()}
      tab="results"
      onTab={vi.fn()}
      onToggleSave={vi.fn()}
      selectedIds={[]}
      onToggleSelect={vi.fn()}
      onOpen={vi.fn()}
      onCompare={vi.fn()}
      {...overrides}
    />
  );
}

describe("Board tabs", () => {
  it("follows the ARIA tab pattern: one tab stop, a labelled panel, arrow keys", async () => {
    const onTab = vi.fn();
    render(board({ onTab }));
    const results = screen.getByRole("tab", { name: "Results" });
    const saved = screen.getByRole("tab", { name: "Want to try (2)" });
    expect(results).toHaveAttribute("tabindex", "0");
    expect(saved).toHaveAttribute("tabindex", "-1");
    const panel = screen.getByRole("tabpanel");
    expect(panel).toHaveAttribute("aria-labelledby", results.id);
    expect(results).toHaveAttribute("aria-controls", panel.id);
    expect(panel).toContainElement(screen.getByTestId(`card-${fogo.id}`));

    results.focus();
    await userEvent.keyboard("{ArrowRight}");
    expect(onTab).toHaveBeenLastCalledWith("saved");
    await userEvent.keyboard("{ArrowLeft}");
    expect(onTab).toHaveBeenLastCalledWith("saved");
    await userEvent.keyboard("{End}");
    expect(onTab).toHaveBeenLastCalledWith("saved");
    await userEvent.keyboard("{Home}");
    expect(onTab).toHaveBeenLastCalledWith("results");
  });
});
