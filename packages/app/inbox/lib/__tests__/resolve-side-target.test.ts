import { describe, expect, it } from "vitest";
import { resolveSideTarget } from "../resolve-side-target";

const SELECTED = { id: "a1" };
const PREVIEW = { id: "first" };

describe("resolveSideTarget", () => {
  it("previews the first row while nothing is selected", () => {
    expect(
      resolveSideTarget({ selectedId: null, selected: null, preview: PREVIEW })
    ).toBe(PREVIEW);
  });

  it("shows the selected artifact over the preview", () => {
    expect(
      resolveSideTarget({
        selectedId: "n1",
        selected: SELECTED,
        preview: PREVIEW,
      })
    ).toBe(SELECTED);
  });

  it("shows nothing for a selected row with no artifact, never the preview", () => {
    expect(
      resolveSideTarget({ selectedId: "n2", selected: null, preview: PREVIEW })
    ).toBeNull();
  });
});
