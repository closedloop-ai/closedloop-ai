import { describe, expect, it } from "vitest";
import { branchPhaseLifecycleFromAssociatedPullRequests } from "./branch-phase-lifecycle";

describe("branchPhaseLifecycleFromAssociatedPullRequests — undefined collection", () => {
  it("returns empty cycles and boundaries when collection is undefined (null-coalesce arm)", () => {
    const result = branchPhaseLifecycleFromAssociatedPullRequests(undefined);
    expect(result).toEqual({
      pullRequestCycles: [],
      ambiguousWriteAfter: [],
    });
  });
});
