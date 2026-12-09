import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AllocationInvalidationWork } from "./allocation-invalidation-sink";

const ORGANIZATION = "aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaaa";
const SESSION = "cccccccc-cccc-7ccc-8ccc-cccccccccccc";

const state = vi.hoisted(() => ({
  deriveFails: true,
  pages: [] as { id: string; organizationId: string }[][],
  drained: undefined as AllocationInvalidationWork | undefined,
}));

vi.mock("@repo/database", async (importOriginal) => {
  const { Prisma } = await importOriginal<typeof import("@repo/database")>();
  const db = {
    attributionBackfillRun: {
      findFirst: () =>
        Promise.resolve({ id: "run", cursor: null, counts: null }),
      update: () => Promise.resolve({ id: "run" }),
    },
    artifact: {
      findMany: () => Promise.resolve(state.pages.shift() ?? []),
    },
  };
  const withDb = Object.assign(
    (fn: (client: typeof db) => unknown) => Promise.resolve(fn(db)),
    {
      tx: () => {
        if (state.deriveFails) {
          state.deriveFails = false;
          return Promise.reject(new Error("org transaction failed"));
        }
        return Promise.resolve({ next: {}, changed: [] });
      },
    }
  );
  return { Prisma, withDb };
});
vi.mock("./backfill-session-evidence", () => ({
  backfillSessionEvidence: vi.fn(),
}));
vi.mock("./derive-implementation-evidence", () => ({
  deriveImplementationEvidence: vi.fn(),
}));
vi.mock("./session-evidence-links", () => ({
  syncSessionEvidenceLinks: vi.fn(() => Promise.resolve()),
}));
vi.mock("./invalidate-session-allocations", async () => {
  const { takeRecordedAllocationInvalidations } = await import(
    "./allocation-invalidation-sink"
  );
  return {
    recomputeRecordedAllocationInvalidations: vi.fn(() => {
      state.drained = takeRecordedAllocationInvalidations();
      return Promise.resolve();
    }),
  };
});

const { runAttributionBackfill } = await import("./attribution-backfill");

beforeEach(() => {
  state.pages = [[{ id: SESSION, organizationId: ORGANIZATION }]];
});

afterEach(() => {
  state.deriveFails = true;
  state.drained = undefined;
});

describe("runAttributionBackfill allocation invalidation", () => {
  it("withholds the allocation of a session whose organization failed to derive", async () => {
    await runAttributionBackfill({ pageSize: 10 });

    expect(state.drained?.get(ORGANIZATION)).toEqual({
      sessionIds: new Set([SESSION]),
      implementationPendingSessionIds: new Set([SESSION]),
    });
  });

  it("leaves a session whose derivation succeeded unmarked", async () => {
    state.deriveFails = false;

    await runAttributionBackfill({ pageSize: 10 });

    expect(state.drained?.get(ORGANIZATION)).toBeUndefined();
  });
});
