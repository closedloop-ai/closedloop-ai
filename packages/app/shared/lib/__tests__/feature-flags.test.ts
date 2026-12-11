import { describe, expect, it } from "vitest";
import { ArtifactFlag } from "../feature-flags";

const KEBAB_CASE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

describe("ArtifactFlag.BranchDetail", () => {
  it("retains the legacy kebab-case `branch-detail-page` key", () => {
    expect(ArtifactFlag.BranchDetail).toBe("branch-detail-page");
    expect(ArtifactFlag.BranchDetail).toMatch(KEBAB_CASE);
  });

  it("is distinct from the provisioned branches-nav rollout flag", () => {
    expect(ArtifactFlag.BranchDetail).not.toBe(ArtifactFlag.Branches);
    expect(ArtifactFlag.Branches).toBe("branches-nav");
  });
});
