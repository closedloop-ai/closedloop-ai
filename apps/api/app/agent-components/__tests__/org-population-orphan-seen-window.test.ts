import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { encodeComponentSlug } from "@repo/api/src/types/agent-component-analytics";
import { beforeEach, describe, expect, it, vi } from "vitest";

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
  agentSessionsService: { listByArtifactIds: mocks.listByArtifactIds },
}));

import { buildServiceDb } from "@/__tests__/support/agent-components/service-db-double";
import {
  detailOrphanRowRead,
  detailSeenBoundsAggregate,
  isIdentitySpineRead,
  type OrphanUsageShape,
  orphanGroupByCalls,
  REMOVED_ROW_CEILING,
} from "@/__tests__/support/agent-components/usage-lane-doubles";
import { agentComponentsService } from "../service";

const ORG = "org-orphan-seen-window";
const COMPONENT_KIND = AgentComponentKind.Tool;
const COMPONENT_KEY = "bash";
const COMPONENT_SLUG = encodeComponentSlug(COMPONENT_KIND, COMPONENT_KEY, null);

const ORPHAN_SESSIONS = REMOVED_ROW_CEILING + 1;

const HOUR_MS = 3_600_000;

const WINDOW_END = new Date("2026-08-01T00:00:00.000Z");
const WINDOW_START = new Date("2022-12-06T16:00:00.000Z");
const SLICE_START = new Date("2022-12-06T17:00:00.000Z");

describe("ISS-6520 — one component's first-seen instant, list and detail", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listByArtifactIds.mockResolvedValue([]);
  });

  it("derives the list's firstSeenAt from the whole population, not the recent slice", async () => {
    const db = installDb();

    const response = await agentComponentsService.listForOrg(ORG, {
      limit: 50,
      offset: 0,
    });
    const row = findComponent(response);

    expect({
      firstSeenAt: row?.firstSeenAt,
      lastSeenAt: row?.lastSeenAt,
    }).toEqual({
      firstSeenAt: WINDOW_START.toISOString(),
      lastSeenAt: WINDOW_END.toISOString(),
    });
    expect(row?.firstSeenAt).not.toBe(SLICE_START.toISOString());

    const aggregatePasses = orphanGroupByCalls(
      db.agentComponentSessionUsage
    ).filter((call) => !isIdentitySpineRead(call.by));
    expect(aggregatePasses).toHaveLength(1);
    expect(aggregatePasses[0]?.take).toBeUndefined();
  }, 60_000);

  it("agrees with the detail surface, whose own lane truncates on this org", async () => {
    installDb();
    const listRow = findComponent(
      await agentComponentsService.listForOrg(ORG, { limit: 50, offset: 0 })
    );

    installDb();
    const detail = await agentComponentsService.getDetailForOrg(
      ORG,
      COMPONENT_SLUG
    );

    expect(detail?.firstSeenAt).toBe(WINDOW_START.toISOString());
    expect(listRow?.firstSeenAt).toBe(WINDOW_START.toISOString());
  }, 60_000);
});

function usageFixture(): OrphanUsageShape[] {
  const rows: OrphanUsageShape[] = [];
  for (let session = 0; session < ORPHAN_SESSIONS; session++) {
    const invokedAt = new Date(WINDOW_END.getTime() - session * HOUR_MS);
    rows.push({
      agentSessionId: `s-${session}`,
      componentKind: COMPONENT_KIND,
      componentKey: COMPONENT_KEY,
      harness: "claude",
      invocationCount: 1,
      firstInvokedAt: invokedAt,
      lastInvokedAt: invokedAt,
    });
  }
  return rows;
}

function installDb() {
  const rows = usageFixture();
  const db = buildServiceDb(
    {
      agentComponent: { findMany: vi.fn().mockResolvedValue([]) },
      agentComponentSessionUsage: {
        findMany: vi
          .fn()
          .mockImplementation(
            (args?: { where?: Record<string, unknown>; take?: number }) =>
              Promise.resolve(detailOrphanRowRead(rows, args))
          ),
        aggregate: vi
          .fn()
          .mockImplementation(
            (args?: { where?: { OR?: Record<string, unknown>[] } }) =>
              Promise.resolve(detailSeenBoundsAggregate(rows, args))
          ),
      },
    },
    rows
  );
  mocks.withDb.mockImplementation((callback: (client: unknown) => unknown) =>
    callback(db)
  );
  mocks.withDb.tx.mockImplementation((callback: (client: unknown) => unknown) =>
    callback(db)
  );
  return db;
}

function findComponent(response: { items: { name: string; kind: string }[] }) {
  return response.items.find(
    (item) => item.kind === COMPONENT_KIND && item.name === COMPONENT_KEY
  ) as
    | { name: string; kind: string; firstSeenAt: string; lastSeenAt: string }
    | undefined;
}
