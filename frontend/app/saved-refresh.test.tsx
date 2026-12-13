import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { SavedRefresh } from "./saved-refresh";
import { PLACES } from "./fixtures/places";

const place = { ...PLACES[2], updatedAt: "2026-07-01T23:30:00+00:00" };

describe("SavedRefresh", () => {
  it("shows the London date of the data", () => {
    render(<SavedRefresh place={place} state="idle" onRefresh={vi.fn()} />);
    expect(screen.getByText("Updated 2 Jul 2026")).toBeInTheDocument();
  });
});
