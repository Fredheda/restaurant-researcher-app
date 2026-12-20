import { describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SearchBar } from "./search-bar";
import { PLACES } from "./fixtures/places";

const ONE = [PLACES[0]];

describe("SearchBar", () => {
  it("sends nothing for an empty query", async () => {
    const searchFn = vi.fn();
    render(<SearchBar onResults={vi.fn()} searchFn={searchFn} />);
    await userEvent.type(screen.getByLabelText("Search places"), "   {Enter}");
    expect(searchFn).not.toHaveBeenCalled();
  });

  it("shows busy while waiting and ignores a second submit", async () => {
    let finish: (p: typeof ONE) => void = () => {};
    const searchFn = vi.fn().mockReturnValue(new Promise((resolve) => (finish = resolve)));
    render(<SearchBar onResults={vi.fn()} searchFn={searchFn} />);
    await userEvent.type(screen.getByLabelText("Search places"), "ramen{Enter}{Enter}");
    expect(screen.getByRole("button", { name: "Searching…" })).toBeDisabled();
    expect(searchFn).toHaveBeenCalledTimes(1);
    finish(ONE);
    await waitFor(() => expect(screen.getByRole("button", { name: "Search" })).toBeEnabled());
  });

  it("ignores the answer of a search that was cleared while running", async () => {
    let finish: (p: typeof ONE) => void = () => {};
    const searchFn = vi.fn().mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const onResults = vi.fn();
    render(<SearchBar onResults={onResults} searchFn={searchFn} />);
    await userEvent.type(screen.getByLabelText("Search places"), "ramen{Enter}");
    await userEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(screen.getByRole("button", { name: "Search" })).toBeEnabled();
    await act(async () => finish(ONE));
    expect(onResults).not.toHaveBeenCalled();
  });
});
