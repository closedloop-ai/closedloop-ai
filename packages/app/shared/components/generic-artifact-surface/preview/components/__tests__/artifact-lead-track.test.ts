import { ARTIFACT_IDENTITY_COLUMN_WIDTH_PX } from "@repo/app/shared/lib/column-width";
import { describe, expect, it } from "vitest";
import { artifactLeadTrack } from "../artifact-lead-track";

describe("title track allocation (ISS-13634)", () => {
  it("reserves the wider identity default before distributing spare width", () => {
    expect(artifactLeadTrack(ARTIFACT_IDENTITY_COLUMN_WIDTH_PX, false)).toBe(
      "minmax(280px, 1fr)"
    );
  });
  it("gives spare grid width to the title, without shrinking its minimum", () => {
    expect(artifactLeadTrack(280, false)).toBe("minmax(280px, 1fr)");
  });
  it("honors explicit user widths exactly", () => {
    expect(artifactLeadTrack(321, true)).toBe("321px");
  });
  it.each([true, false])(
    "retains hierarchy indentation with fixed=%s",
    (fixed) => {
      const minimum =
        "calc(280px + (var(--icon-lg) + var(--density-cozy)) * 2)";
      expect(artifactLeadTrack(280, fixed, 3)).toBe(
        fixed ? minimum : `minmax(${minimum}, 1fr)`
      );
    }
  );
});
