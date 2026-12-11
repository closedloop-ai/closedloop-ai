import { GridTableV2LeadingRail } from "@closedloop-ai/design-system/components/ui/grid-table-v2-leading-rail";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

describe("GridTableV2LeadingRail", () => {
  it("renders the handle slot, then the utility, with no checkbox", () => {
    const { container } = render(
      <GridTableV2LeadingRail handle={<button type="button">handle</button>}>
        <span>star</span>
      </GridTableV2LeadingRail>
    );

    const handle = screen.getByText("handle");
    const star = screen.getByText("star");
    expect(
      Array.from(container.querySelectorAll("button, span > span > span"))
    ).toEqual([handle, star]);
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("gives the star the whole rail as its hit area when there is no handle, still drawn 16px in", () => {
    const { container } = render(
      <GridTableV2LeadingRail>
        <span>star</span>
      </GridTableV2LeadingRail>
    );

    const slots = container.querySelectorAll(":scope > span > span");
    expect(slots).toHaveLength(1);
    expect(slots[0]).toHaveClass("w-9", "[&_[data-table-favorite]]:pl-3");
    expect(slots[0]).toHaveTextContent("star");
  });
});
