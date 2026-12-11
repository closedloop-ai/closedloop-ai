import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  withDb: vi.fn(),
  tx: vi.fn(),
  derive: vi.fn(),
  project: vi.fn(),
}));

vi.mock("@repo/database", () => ({
  withDb: Object.assign(mocks.withDb, { tx: mocks.tx }),
}));
vi.mock(
  "@/app/agent-sessions/service/attribution/derive-implementation-evidence",
  () => ({ deriveImplementationEvidence: mocks.derive })
);
vi.mock(
  "@/app/agent-sessions/service/attribution/session-allocation-projection",
  () => ({
    AllocationProjectionSkip: {
      NotReconciled: "not_reconciled",
      Superseded: "superseded",
      ImplementationPending: "implementation_pending",
      Failed: "failed",
    },
    persistSessionAllocationProjection: mocks.project,
  })
);

import { allocationInvalidationStorage } from "@/app/agent-sessions/service/attribution/allocation-invalidation-sink";
import { seedSessionAllocations } from "../vibe-seed/derived/allocations";
import type { VibeSeedContext } from "../vibe-seed/stage";

const organizationId = "org-seed";
const sessionIds = ["session-a", "session-b", "session-c"];

describe("seedSessionAllocations", () => {
  const log = vi.fn();
  const context = { organizationId, log } as unknown as VibeSeedContext;
  let hadInvalidationScope = false;

  beforeEach(() => {
    vi.clearAllMocks();
    hadInvalidationScope = false;
    mocks.withDb.mockImplementation((run) =>
      run({
        sessionDetail: {
          findMany: vi
            .fn()
            .mockResolvedValue(
              sessionIds.map((artifactId) => ({ artifactId }))
            ),
        },
      })
    );
    mocks.tx.mockImplementation((run) => run({}));
    mocks.derive.mockImplementation(() => {
      hadInvalidationScope = allocationInvalidationStorage().getStore() != null;
      return Promise.resolve();
    });
  });

  it("reports each skip reason and fails on a partial projection fault", async () => {
    mocks.project
      .mockResolvedValueOnce({ stored: true, shareRows: 2 })
      .mockResolvedValueOnce({ stored: false, skip: "failed" })
      .mockResolvedValueOnce({ stored: false, skip: "superseded" });

    await expect(seedSessionAllocations(context)).rejects.toThrow(
      "failed for 1 session(s) and could not reconcile 0 session(s)"
    );
    expect(hadInvalidationScope).toBe(true);
    expect(log).toHaveBeenCalledWith(
      "allocation projection: 1 session(s), 2 share(s); skipped not_reconciled=0, superseded=1, implementation_pending=0, failed=1"
    );
  });

  it("fails when evidence was derived but a session cannot reconcile", async () => {
    mocks.project
      .mockResolvedValueOnce({ stored: true, shareRows: 1 })
      .mockResolvedValueOnce({ stored: false, skip: "not_reconciled" })
      .mockResolvedValueOnce({ stored: true, shareRows: 1 });

    await expect(seedSessionAllocations(context)).rejects.toThrow(
      "failed for 0 session(s) and could not reconcile 1 session(s)"
    );
    expect(hadInvalidationScope).toBe(true);
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining("not_reconciled=1")
    );
  });
});
