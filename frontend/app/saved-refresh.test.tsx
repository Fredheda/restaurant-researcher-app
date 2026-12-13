import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SavedRefresh } from "./saved-refresh";
import { PLACES } from "./fixtures/places";

const place = { ...PLACES[2], name: "Kept One", updatedAt: "2026-01-05T23:30:00+00:00" };

describe("SavedRefresh", () => {
  it("shows the London date of the data", () => {
    render(<SavedRefresh place={{ ...place, updatedAt: "2026-07-01T23:30:00+00:00" }} onRefresh={vi.fn()} />);
    expect(screen.getByText("Updated 2 Jul 2026")).toBeInTheDocument();
  });

  it("blocks a second press while refreshing", async () => {
    let finish = () => {};
    const onRefresh = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    render(<SavedRefresh place={place} onRefresh={onRefresh} />);
    await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(screen.getByRole("button", { name: "Refreshing…" })).toBeDisabled();
    finish();
    expect(await screen.findByRole("button", { name: "Refresh" })).toBeEnabled();
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it("says when it failed and clears that on the next success", async () => {
    const onRefresh = vi.fn().mockRejectedValueOnce(new Error("503")).mockResolvedValue(undefined);
    render(<SavedRefresh place={place} onRefresh={onRefresh} />);
    await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not refresh Kept One. Try again.");
    await userEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
