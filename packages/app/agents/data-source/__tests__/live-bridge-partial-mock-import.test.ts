import { describe, expect, it, vi } from "vitest";

vi.mock("../../hooks/use-agent-sessions", () => ({
  useAgentSessions: vi.fn(),
}));

vi.mock("../../../branches/hooks/use-branches", () => ({
  useBranchesPageData: vi.fn(),
}));

const IMPORT_TIMEOUT_MS = 30_000;

describe("live bridge module import under a partial hooks mock", () => {
  it(
    "imports the sessions bridge without reading agentSessionKeys",
    async () => {
      const bridge = await import("../agent-sessions-live-bridge");

      expect(typeof bridge.AgentSessionsLiveBridge).toBe("function");
    },
    IMPORT_TIMEOUT_MS
  );

  it(
    "imports the branches bridge without reading branchesKeys",
    async () => {
      const bridge = await import(
        "../../../branches/data-source/branches-live-bridge"
      );

      expect(typeof bridge.BranchesLiveBridge).toBe("function");
    },
    IMPORT_TIMEOUT_MS
  );

  it(
    "defers the derivation to call time, where the mock's gap is visible",
    async () => {
      vi.resetModules();
      vi.doMock("../../hooks/agent-session-keys", () => ({}));
      const { agentSessionAlwaysConvergePrefixes } = await import(
        "../../hooks/agent-session-cache-convergence"
      );

      expect(() => agentSessionAlwaysConvergePrefixes()).toThrow();
      vi.doUnmock("../../hooks/agent-session-keys");
      vi.resetModules();
    },
    IMPORT_TIMEOUT_MS
  );
});
