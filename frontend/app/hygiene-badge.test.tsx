import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { HygieneBadge } from "./hygiene-badge";

describe("HygieneBadge", () => {
  it("treats 0 as a real rating", () => {
    render(<HygieneBadge rating={0} />);
    expect(screen.getByRole("img", { name: "Food hygiene rating 0 out of 5" })).toHaveTextContent("0");
  });

  it("shows a not-rated state when the FSA has no match", () => {
    render(<HygieneBadge rating={null} />);
    expect(
      screen.getByRole("img", { name: "Food hygiene rating: not rated" })
    ).toHaveTextContent("Not rated");
  });

  it("renders nothing when the rating is unknown", () => {
    const { container } = render(<HygieneBadge rating={undefined} />);
    expect(container).toBeEmptyDOMElement();
  });
});
