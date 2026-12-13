import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Card } from "./card";
import { DetailOverlay } from "./detail-overlay";
import { PLACES } from "./fixtures/places";

const sabor = PLACES.find((p) => p.id === "sabor-mayfair")!;
const saveName = "Save Sabor to Want to try";

describe("Card save control", () => {
  it("shows an unpressed Save button that reports the place on click", async () => {
    const onToggleSave = vi.fn();
    render(
      <Card
        place={sabor}
        selected={false}
        onToggleSelect={vi.fn()}
        onOpen={vi.fn()}
        saved={false}
        onToggleSave={onToggleSave}
      />,
    );
    const button = screen.getByRole("button", { name: saveName });
    expect(button).toHaveAttribute("aria-pressed", "false");
    expect(button).toHaveTextContent("Save");
    await userEvent.click(button);
    expect(onToggleSave).toHaveBeenCalledWith(sabor);
  });

  it("shows a saved place as pressed", () => {
    render(
      <Card
        place={sabor}
        selected={false}
        onToggleSelect={vi.fn()}
        onOpen={vi.fn()}
        saved
        onToggleSave={vi.fn()}
      />,
    );
    const button = screen.getByRole("button", { name: saveName });
    expect(button).toHaveAttribute("aria-pressed", "true");
    expect(button).toHaveTextContent(/^✓ Save$/);
  });

  it("does not open the detail view when the save button is tapped", async () => {
    const onOpen = vi.fn();
    render(
      <Card
        place={sabor}
        selected={false}
        onToggleSelect={vi.fn()}
        onOpen={onOpen}
        saved={false}
        onToggleSave={vi.fn()}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: saveName }));
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("leaves the open button first among the card's buttons, whatever the save control", () => {
    render(
      <Card
        place={sabor}
        selected={false}
        onToggleSelect={vi.fn()}
        onOpen={vi.fn()}
        saved={false}
        onToggleSave={vi.fn()}
      />,
    );
    const first = screen.getAllByRole("button")[0];
    expect(first).toHaveTextContent("Sabor");
  });

  it("has no save control unless the parent passes a handler", () => {
    render(<Card place={sabor} selected={false} onToggleSelect={vi.fn()} onOpen={vi.fn()} />);
    expect(screen.queryByRole("button", { name: saveName })).toBeNull();
  });
});

describe("DetailOverlay save control", () => {
  it("shows Save, reports the place on click, and shows Saved once saved", async () => {
    const onToggleSave = vi.fn();
    const { rerender } = render(
      <DetailOverlay
        place={sabor}
        onClose={vi.fn()}
        onRate={vi.fn()}
        saved={false}
        onToggleSave={onToggleSave}
      />,
    );
    const button = screen.getByRole("button", { name: saveName });
    expect(button).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(button);
    expect(onToggleSave).toHaveBeenCalledWith(sabor);
    rerender(
      <DetailOverlay place={sabor} onClose={vi.fn()} onRate={vi.fn()} saved onToggleSave={onToggleSave} />,
    );
    expect(screen.getByRole("button", { name: saveName })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: saveName })).toHaveTextContent(/^✓ Save$/);
  });

  it("has no save control unless the parent passes a handler", () => {
    render(<DetailOverlay place={sabor} onClose={vi.fn()} onRate={vi.fn()} />);
    expect(screen.queryByRole("button", { name: saveName })).toBeNull();
  });
});
