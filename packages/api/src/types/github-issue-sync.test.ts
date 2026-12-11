import { describe, expect, it } from "vitest";
import { gitHubIssueSyncSettingsSchema } from "./github-issue-sync.ts";

describe("GitHub issue synchronization settings boundary", () => {
  it("keeps Project mirroring enabled when omitted by an older client", () => {
    expect(gitHubIssueSyncSettingsSchema.parse({ enabled: true })).toEqual({
      enabled: true,
      mirrorProjects: true,
    });
  });

  it("rejects invalid or silently ignored configuration", () => {
    for (const input of [
      { enabled: "true" },
      { enabled: true, mirrorProjects: false },
      { enabled: true, destinationProjectId: "catch-all" },
    ]) {
      expect(gitHubIssueSyncSettingsSchema.safeParse(input).success).toBe(
        false
      );
    }
  });
});
