import { describe, expect, it } from "vitest";
import { isMergedPrPopulationUnmeasured } from "./delivery-measurement";

describe("isMergedPrPopulationUnmeasured", () => {
  it("calls a session-linked population with nothing verified unmeasured", () => {
    expect(
      isMergedPrPopulationUnmeasured({
        hasSessionLinkedMergedPrs: true,
        hasVerifiedMergedPrs: false,
      })
    ).toBe(true);
  });

  it("calls a partially verified population measured", () => {
    expect(
      isMergedPrPopulationUnmeasured({
        hasSessionLinkedMergedPrs: true,
        hasVerifiedMergedPrs: true,
      })
    ).toBe(false);
  });

  it("calls an org with no session-linked merged PRs measured, not unmeasured", () => {
    expect(
      isMergedPrPopulationUnmeasured({
        hasSessionLinkedMergedPrs: false,
        hasVerifiedMergedPrs: false,
      })
    ).toBe(false);
  });
});
