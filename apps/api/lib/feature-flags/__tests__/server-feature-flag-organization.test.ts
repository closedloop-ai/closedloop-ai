import { beforeEach, describe, expect, it, vi } from "vitest";

const { isFeatureFlagEnabledForGroup } = vi.hoisted(() => ({
  isFeatureFlagEnabledForGroup: vi.fn(),
}));

vi.mock("@repo/analytics/feature-flags", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@repo/analytics/feature-flags")>()),
  isFeatureFlagEnabledForGroup,
}));

import { evaluateServerFeatureFlagForOrganization } from "../server-feature-flag-evaluation";
import { SESSION_MESH_V1_SERVER_FLAG } from "../server-feature-flags";

describe("evaluateServerFeatureFlagForOrganization", () => {
  beforeEach(() => {
    isFeatureFlagEnabledForGroup.mockResolvedValue(null);
  });

  it("asks for the org's company group, keyed by its Clerk id", async () => {
    isFeatureFlagEnabledForGroup.mockResolvedValue(true);

    await expect(
      evaluateServerFeatureFlagForOrganization(
        SESSION_MESH_V1_SERVER_FLAG,
        "org_clerk_1"
      )
    ).resolves.toBe(true);
    expect(isFeatureFlagEnabledForGroup).toHaveBeenCalledWith(
      SESSION_MESH_V1_SERVER_FLAG.key,
      { type: "company", key: "org_clerk_1" }
    );
  });

  it("passes an unanswered lookup through as null", async () => {
    await expect(
      evaluateServerFeatureFlagForOrganization(
        SESSION_MESH_V1_SERVER_FLAG,
        "org_clerk_1"
      )
    ).resolves.toBeNull();
  });
});
