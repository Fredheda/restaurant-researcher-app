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
  it("shows the results tab by default with the saved count on the other tab", () => {
    render(board());
    expect(screen.getByRole("tab", { name: "Results" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(
      screen.getByRole("tab", { name: "Want to try (2)" }),
    ).toHaveAttribute("aria-selected", "false");
    expect(screen.getByTestId(`card-${fogo.id}`)).toBeInTheDocument();
    expect(screen.queryByTestId(`card-${sabor.id}`)).toBeNull();
  });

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

  it("reports the tab the user taps", async () => {
    const onTab = vi.fn();
    render(board({ onTab }));
    await userEvent.click(screen.getByRole("tab", { name: "Want to try (2)" }));
    expect(onTab).toHaveBeenCalledWith("saved");
  });

  it("lists the saved places, in the given order, on the saved tab", () => {
    render(board({ tab: "saved" }));
    const ids = screen
      .getAllByTestId(/^card-/)
      .map((el) => el.getAttribute("data-testid"));
    expect(ids).toEqual([`card-${sabor.id}`, `card-${padella.id}`]);
    expect(screen.queryByTestId(`card-${fogo.id}`)).toBeNull();
  });

  it("marks a result as saved when it is in the saved list", () => {
    render(board({ places: [sabor], savedPlaces: [sabor] }));
    expect(
      screen.getByRole("button", { name: "Save Sabor to Want to try" }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  it("reports the place from a card's save button", async () => {
    const onToggleSave = vi.fn();
    render(board({ onToggleSave }));
    await userEvent.click(
      screen.getByRole("button", { name: /^Save .* to Want to try$/ }),
    );
    expect(onToggleSave).toHaveBeenCalledWith(fogo);
  });

  it("shows no count and a loading line while the saved list loads", () => {
    render(board({ tab: "saved", savedPlaces: [], savedStatus: "loading" }));
    expect(
      screen.getByRole("tab", { name: "Want to try" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Loading your saved places…")).toBeInTheDocument();
    expect(screen.queryByText(/nothing saved yet/i)).toBeNull();
  });

  it("says the load failed, with a retry, and never the empty text or a zero", async () => {
    const onRetry = vi.fn();
    render(
      board({ tab: "saved", savedPlaces: [], savedStatus: "failed", onRetry }),
    );
    expect(
      screen.getByRole("tab", { name: "Want to try" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Could not load your saved places."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/nothing saved yet/i)).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it("says so when nothing is saved yet", () => {
    render(board({ tab: "saved", savedPlaces: [] }));
    expect(
      screen.getByRole("tab", { name: "Want to try (0)" }),
    ).toBeInTheDocument();
    expect(screen.getByText(/nothing saved yet/i)).toBeInTheDocument();
  });
});
