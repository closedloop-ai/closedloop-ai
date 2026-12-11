import { describe, expect, it } from "vitest";
import { buildDesktopServerCapabilities } from "./desktop-server-capabilities";

describe("buildDesktopServerCapabilities", () => {
  it("advertises every additive sync payload capability and no command signing", () => {
    expect(buildDesktopServerCapabilities()).toEqual({
      agentSessionSync: true,
      agentSessionSyncCompression: true,
      agentSessionSyncActivityChunking: true,
      agentSessionSyncPrRefChunking: true,
      agentSessionSyncMonitoredActivity: true,
      agentSessionSyncSpanExtent: true,
      agentSessionSyncHumanTurnTimestamps: true,
      agentSessionSyncAgentTurnTimestamps: true,
      agentSessionSyncTokenEventOwner: true,
      agentSessionSyncOperationEvidencePaging: true,
      agentSessionSyncOperationEvidenceUnboundedPaging: true,
    });
  });
});
