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
  type OrphanUsageShape,
  REMOVED_ROW_CEILING,
} from "@/__tests__/support/agent-components/usage-lane-doubles";
import { agentComponentsService } from "../service";

const ORG = "org-canonical-usage-total";

const TOOL_KIND = "tool";
const TOOL_KEY = "bash";

const TOOL_FEBRUARY_SESSIONS = 240;
const TOOL_MARCH_SESSIONS = 160;
const TOOL_SESSIONS = 400;
const TOOL_FEBRUARY_INVOCATIONS = 480;
const TOOL_MARCH_INVOCATIONS = 160;
const TOOL_INVOCATIONS = 640;

const NOISE_IDENTITIES = 40;
const NOISE_SESSIONS_EACH = REMOVED_ROW_CEILING / NOISE_IDENTITIES;

const STALE_IDENTITIES = 500;

const NOISE_INVOKED_AT = new Date("2026-07-15T00:00:00.000Z");
const FEBRUARY_INVOKED_AT = new Date("2026-02-10T00:00:00.000Z");
const MARCH_INVOKED_AT = new Date("2026-03-10T00:00:00.000Z");

const FEBRUARY_WINDOW = {
  startDate: "2026-02-01T00:00:00.000Z",
  endDate: "2026-02-28T23:59:59.000Z",
};
const MARCH_WINDOW = {
  startDate: "2026-03-01T00:00:00.000Z",
  endDate: "2026-03-31T23:59:59.000Z",
};
const CONTAINING_WINDOW = {
  startDate: "2026-01-01T00:00:00.000Z",
  endDate: "2026-12-31T23:59:59.000Z",
};
const CONTAINED_WINDOW = {
  startDate: "2026-02-01T00:00:00.000Z",
  endDate: "2026-03-31T23:59:59.000Z",
};

const LIST = { limit: 5000, offset: 0 };

describe("ISS-5516 — one component, one usage total, whichever view asks", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listByArtifactIds.mockResolvedValue([]);
  });

  it("reports the same invocations and sessions on the All tab, the kind tab, search, and the detail page", async () => {
    installDb();
    const allRow = findTool(await agentComponentsService.listForOrg(ORG, LIST));

    installDb();
    const kindRow = findTool(
      await agentComponentsService.listForOrg(ORG, {
        ...LIST,
        kinds: [TOOL_KIND],
      })
    );

    installDb();
    const searchRow = findTool(
      await agentComponentsService.listForOrg(ORG, {
        ...LIST,
        search: TOOL_KEY,
      })
    );

    installDb();
    const detail = await agentComponentsService.getDetailForOrg(
      ORG,
      encodeComponentSlug(TOOL_KIND, TOOL_KEY, null)
    );

    expect(detail?.invocations).toBe(TOOL_INVOCATIONS);
    expect(detail?.sessions).toBe(TOOL_SESSIONS);
    expect(allRow?.invocations).toBe(TOOL_INVOCATIONS);
    expect(allRow?.sessions).toBe(TOOL_SESSIONS);
    expect(kindRow?.invocations).toBe(TOOL_INVOCATIONS);
    expect(kindRow?.sessions).toBe(TOOL_SESSIONS);
    expect(searchRow?.invocations).toBe(TOOL_INVOCATIONS);
    expect(searchRow?.sessions).toBe(TOOL_SESSIONS);
  });

  it("never lets a kind facet total exceed that kind's population inside the All tab", async () => {
    installDb();
    const all = await agentComponentsService.listForOrg(ORG, LIST);

    let perKindSum = 0;
    for (const kind of fixtureKinds()) {
      installDb();
      const filtered = await agentComponentsService.listForOrg(ORG, {
        ...LIST,
        kinds: [kind],
      });
      const withinAll = all.items.filter((item) => item.kind === kind).length;
      expect(filtered.total).toBeLessThanOrEqual(withinAll);
      expect(filtered.total).toBe(withinAll);
      perKindSum += filtered.total;
    }

    expect(all.total).toBe(NOISE_IDENTITIES + STALE_IDENTITIES + 1);
    expect(perKindSum).toBe(all.total);
  });

  it("never lets a narrower date window return MORE components than the window containing it", async () => {
    installDb();
    const containing = await agentComponentsService.listForOrg(ORG, {
      ...LIST,
      ...CONTAINING_WINDOW,
    });

    installDb();
    const contained = await agentComponentsService.listForOrg(ORG, {
      ...LIST,
      ...CONTAINED_WINDOW,
    });

    expect(contained.total).toBeLessThanOrEqual(containing.total);
    expect(containing.total).toBe(NOISE_IDENTITIES + STALE_IDENTITIES + 1);
    expect(contained.total).toBe(STALE_IDENTITIES + 1);
  });

  it("sums a component's disjoint windows to its unwindowed total", async () => {
    installDb();
    const february = findTool(
      await agentComponentsService.listForOrg(ORG, {
        ...LIST,
        ...FEBRUARY_WINDOW,
      })
    );

    installDb();
    const march = findTool(
      await agentComponentsService.listForOrg(ORG, { ...LIST, ...MARCH_WINDOW })
    );

    installDb();
    const allTime = findTool(
      await agentComponentsService.listForOrg(ORG, LIST)
    );

    expect(february?.invocations).toBe(TOOL_FEBRUARY_INVOCATIONS);
    expect(march?.invocations).toBe(TOOL_MARCH_INVOCATIONS);
    expect(allTime?.invocations).toBe(TOOL_INVOCATIONS);
    expect((february?.invocations ?? 0) + (march?.invocations ?? 0)).toBe(
      allTime?.invocations
    );
    expect(february?.sessions).toBe(TOOL_FEBRUARY_SESSIONS);
    expect(march?.sessions).toBe(TOOL_MARCH_SESSIONS);
  });
});

function fixtureKinds(): string[] {
  return ["skill", "command", TOOL_KIND];
}

function usageFixture(): OrphanUsageShape[] {
  const rows: OrphanUsageShape[] = [];
  for (let identity = 0; identity < NOISE_IDENTITIES; identity++) {
    for (let session = 0; session < NOISE_SESSIONS_EACH; session++) {
      rows.push({
        agentSessionId: `s-noise-${identity}-${session}`,
        componentKind: "skill",
        componentKey: `noisy-skill-${identity}`,
        invocationCount: 1,
        firstInvokedAt: NOISE_INVOKED_AT,
        lastInvokedAt: NOISE_INVOKED_AT,
      });
    }
  }
  for (let identity = 0; identity < STALE_IDENTITIES; identity++) {
    rows.push({
      agentSessionId: `s-stale-${identity}`,
      componentKind: "command",
      componentKey: `stale-command-${identity}`,
      invocationCount: 1,
      firstInvokedAt: FEBRUARY_INVOKED_AT,
      lastInvokedAt: FEBRUARY_INVOKED_AT,
    });
  }
  for (let session = 0; session < TOOL_FEBRUARY_SESSIONS; session++) {
    rows.push({
      agentSessionId: `s-tool-feb-${session}`,
      componentKind: TOOL_KIND,
      componentKey: TOOL_KEY,
      harness: "claude",
      invocationCount: 2,
      firstInvokedAt: FEBRUARY_INVOKED_AT,
      lastInvokedAt: FEBRUARY_INVOKED_AT,
    });
  }
  for (let session = 0; session < TOOL_MARCH_SESSIONS; session++) {
    rows.push({
      agentSessionId: `s-tool-mar-${session}`,
      componentKind: TOOL_KIND,
      componentKey: TOOL_KEY,
      harness: "claude",
      invocationCount: 1,
      firstInvokedAt: MARCH_INVOKED_AT,
      lastInvokedAt: MARCH_INVOKED_AT,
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
}

function findTool(response: { items: { name: string; kind: string }[] }) {
  return response.items.find(
    (item) => item.kind === TOOL_KIND && item.name === TOOL_KEY
  ) as
    | { name: string; kind: string; invocations: number; sessions: number }
    | undefined;
}
