import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { encodeComponentSlug } from "@repo/api/src/types/agent-component-analytics";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  orphanFixtureFindMany,
  type WhereClause,
} from "@/__tests__/support/agent-components/usage-lane-doubles";

const mocks = vi.hoisted(() => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  listByArtifactIds: vi.fn(),
  Prisma: { TransactionIsolationLevel: { RepeatableRead: "RepeatableRead" } },
}));

vi.mock("@repo/database", () => ({
  withDb: mocks.withDb,
  Prisma: mocks.Prisma,
}));

vi.mock("../../agent-sessions/service", () => ({
  agentSessionsService: {
    listByArtifactIds: mocks.listByArtifactIds,
  },
}));

import { agentComponentsService } from "../service";

const ORGANIZATION_ID = "org-1";
const SESSION_ID = "session-orphan";
const COMPONENT_KEY = "my-skill";
const ORPHAN_SLUG = encodeComponentSlug(
  AgentComponentKind.Skill,
  COMPONENT_KEY,
  null
);

const BATCHED_PEAK_IN_FLIGHT = 5;

function orphanUsageRow() {
  return {
    agentSessionId: SESSION_ID,
    invocationCount: 3,
    errorCount: 0,
    gitBranch: "",
    harness: "claude",
    componentKind: AgentComponentKind.Skill,
    componentKey: COMPONENT_KEY,
    definitionVersionId: "dv-1",
    lastInvokedAt: new Date("2026-01-10T00:00:00.000Z"),
    session: {
      artifactId: SESSION_ID,
      artifact: { organizationId: ORGANIZATION_ID },
    },
  };
}

type ConcurrencyProbe = { peak: number };

function installOrphanOnlyDb(): ConcurrencyProbe {
  const probe: ConcurrencyProbe = { peak: 0 };
  let inFlight = 0;

  const trackedDelegate = <T>(value: T) =>
    vi.fn(async (): Promise<T> => {
      inFlight += 1;
      probe.peak = Math.max(probe.peak, inFlight);
      await Promise.resolve();
      inFlight -= 1;
      return value;
    });

  const trackedOrphanDelegate = <T>(rows: readonly T[]) =>
    vi.fn(async (args?: { where?: WhereClause }): Promise<T[]> => {
      inFlight += 1;
      probe.peak = Math.max(probe.peak, inFlight);
      await Promise.resolve();
      inFlight -= 1;
      return orphanFixtureFindMany(rows, args?.where);
    });

  const db = {
    agentComponent: { findMany: trackedDelegate([]) },
    agentComponentSessionUsage: {
      findMany: trackedOrphanDelegate([orphanUsageRow()]),
    },
    artifactLink: { findMany: trackedDelegate([]) },
    sessionDetail: { findMany: trackedDelegate([]) },
    agentComponentInvocation: {
      findMany: trackedDelegate([]),
      groupBy: trackedDelegate([]),
    },
    definitionVersion: { findMany: trackedDelegate([]) },
  };

  mocks.withDb.mockImplementation((callback: (client: unknown) => unknown) =>
    callback(db)
  );
  mocks.withDb.tx.mockImplementation((callback: (client: unknown) => unknown) =>
    callback(db)
  );
  return probe;
}

describe("getDetailForOrg — orphan-only read batching (ISS-4886)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listByArtifactIds.mockResolvedValue([]);
  });

  it("issues the four independent orphan-only reads concurrently, not serially", async () => {
    const probe = installOrphanOnlyDb();

    const result = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      ORPHAN_SLUG
    );

    expect(result).not.toBeNull();
    expect(probe.peak).toBeGreaterThanOrEqual(BATCHED_PEAK_IN_FLIGHT);
  });
});
