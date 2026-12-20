import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { RatingSheet } from "./rating-sheet";
import type { Visit } from "./visits";

const blank: Visit = {
  id: "v1",
  placeId: "p1",
  visitedOn: "2026-12-19",
  restaurant: null,
  vibe: null,
  staff: null,
  service: null,
  note: null,
  items: [],
};

function setup(props: Partial<Parameters<typeof RatingSheet>[0]> = {}) {
  const onSave = vi.fn().mockResolvedValue(undefined);
  const onClose = vi.fn();
  render(
    <RatingSheet placeName="Sabor" visit={blank} isNew onSave={onSave} onClose={onClose} {...props} />,
  );
  return { onSave, onClose };
}

const saveButton = () => screen.getByRole("button", { name: "Save visit" });
const star = (group: string, name: string) =>
  within(screen.getByRole("radiogroup", { name: group })).getByRole("radio", { name });
const question = () => screen.queryByRole("alertdialog", { name: "Discard what you entered?" });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 19, 12) });
});
afterEach(() => void vi.useRealTimers());

describe("RatingSheet", () => {
  it("saves what was entered: trimmed, dishes first, without the empty lines", async () => {
    const { onSave } = setup();
    await userEvent.type(screen.getByLabelText("Name of dish 1"), " Black daal ");
    expect(screen.getByLabelText("Name of dish 1")).toHaveValue(" Black daal ");
    await userEvent.click(star("Stars for Black daal", "5 stars"));
    await userEvent.click(screen.getByRole("button", { name: "Add a cocktail" }));
    await userEvent.type(screen.getByLabelText("Name of cocktail 1"), "Negroni");
    await userEvent.click(screen.getByRole("button", { name: "Add a dish" }));
    await userEvent.type(screen.getByLabelText("Name of dish 2"), "Naan");
    await userEvent.click(screen.getByRole("button", { name: "Add a dish" }));
    await userEvent.click(star("Vibe", "1 star"));
    await userEvent.type(screen.getByLabelText(/^Note/), "  ");
    fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2026-12-14" } });
    await userEvent.click(saveButton());
    expect(onSave.mock.calls[0][0]).toEqual({
      ...blank,
      visitedOn: "2026-12-14",
      vibe: 1,
      items: [
        { kind: "dish", name: "Black daal", stars: 5 },
        { kind: "dish", name: "Naan", stars: null },
        { kind: "cocktail", name: "Negroni", stars: null },
      ],
    });
  });

  it("asks before ✕, Esc or a click outside discards a changed form", async () => {
    const { onClose } = setup();
    await userEvent.type(screen.getByLabelText("Name of dish 1"), "Naan");
    const ways = [
      () => userEvent.click(screen.getByRole("button", { name: "Close" })),
      () => userEvent.keyboard("{Escape}"),
      () => userEvent.click(screen.getByRole("dialog").parentElement!),
    ];
    for (const close of ways) {
      await close();
      expect(question()).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Keep editing" })).toHaveFocus();
      await userEvent.keyboard("{Escape}");
      expect(question()).toBeNull();
    }
    expect(screen.getByRole("button", { name: "Close" })).toHaveFocus();
    expect(screen.getByLabelText("Name of dish 1")).toHaveValue("Naan");
    expect(onClose).not.toHaveBeenCalled();
    await ways[0]();
    await userEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(onClose).toHaveBeenCalledOnce();
  });
});
