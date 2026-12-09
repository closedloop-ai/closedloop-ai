import { AGENT_COMPONENT_INVENTORY_CAP } from "@repo/api/src/types/agent-component";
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
  matchesOrphanWhere,
  type OrphanUsageShape,
  sortByRecency,
  takeRows,
} from "@/__tests__/support/agent-components/usage-lane-doubles";
import { agentComponentsService } from "../service";
import {
  buildPopulationDb,
  type InventoryFixture,
  makeInventoryRow,
  ORG_A,
} from "./org-population-fixtures";

const ORG = "org-facet-invariants";

const FIXTURE_KINDS = ["command", "subagent"] as const;

const INSTALLS_PER_COMMAND = 51;

const COMMAND_IDENTITIES = Math.ceil(
  (AGENT_COMPONENT_INVENTORY_CAP + 1) / INSTALLS_PER_COMMAND
);

const SUBAGENT_IDENTITIES = 51;

const RECENT_SEEN_AT = new Date("2026-07-12T00:00:00.000Z");
const STALE_SEEN_AT = new Date("2026-05-13T00:00:00.000Z");

const TOOL_KIND = "tool";
const TOOL_KEY = "_create_pull_request";
const TOOL_SESSIONS = 55;
const TOOL_INVOCATIONS = 61;

const ORPHAN_ROW_CAP = 20_000;

describe("ISS-4797 — per-kind totals reconcile with the All total", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("sums per-kind totals to exactly the All total", async () => {
    const allTotal = (await listOrg()).total;

    let perKindSum = 0;
    for (const kind of FIXTURE_KINDS) {
      perKindSum += (await listOrg([kind])).total;
    }

    expect(perKindSum).toBe(allTotal);
    expect(allTotal).toBe(COMMAND_IDENTITIES + SUBAGENT_IDENTITIES);
  });

  it("never lets a narrower filter GROW a kind's count (monotonicity)", async () => {
    const all = await listOrg();

    for (const kind of FIXTURE_KINDS) {
      const filtered = await listOrg([kind]);
      const withinAll = all.items.filter((item) => item.kind === kind).length;
      expect(filtered.total).toBeLessThanOrEqual(withinAll);
      expect(filtered.total).toBe(withinAll);
    }
  });

  it("returns the stale kind's ROWS in the All view, not just a reconciled count", async () => {
    const all = await listOrg();

    const subagentNames = all.items
      .filter((item) => item.kind === "subagent")
      .map((item) => item.name);
    expect(subagentNames).toHaveLength(SUBAGENT_IDENTITIES);
    expect(new Set(subagentNames)).toEqual(
      new Set(subagentKeys().map((key) => key))
    );
    expect(all.items).toHaveLength(allIdentityCount());
  });
});

describe("ISS-4799 — one usage population for the list and the detail", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listByArtifactIds.mockResolvedValue([]);
  });

  it("reports the same invocations/sessions on the All row, the kind-filtered row, and the detail", async () => {
    const orphanRows = orphanUsageFixture();

    installServiceDb(orphanRows);
    const allRow = findTool(await agentComponentsService.listForOrg(ORG, LIST));

    installServiceDb(orphanRows);
    const toolRow = findTool(
      await agentComponentsService.listForOrg(ORG, {
        ...LIST,
        kinds: [TOOL_KIND],
      })
    );

    installServiceDb(orphanRows);
    const detail = await agentComponentsService.getDetailForOrg(
      ORG,
      encodeComponentSlug(TOOL_KIND, TOOL_KEY, null)
    );

    expect(detail?.invocations).toBe(TOOL_INVOCATIONS);
    expect(detail?.sessions).toBe(TOOL_SESSIONS);
    expect(allRow?.invocations).toBe(detail?.invocations);
    expect(allRow?.sessions).toBe(detail?.sessions);
    expect(toolRow?.invocations).toBe(detail?.invocations);
    expect(toolRow?.sessions).toBe(detail?.sessions);
  });

  it("keeps the whole usage-only population visible in the All view", async () => {
    const orphanRows = orphanUsageFixture();

    installServiceDb(orphanRows);
    const all = await agentComponentsService.listForOrg(ORG, LIST);

    const identities = new Set(orphanRows.map((row) => row.componentKey));
    expect(all.total).toBe(identities.size);
    expect(new Set(all.items.map((item) => item.name))).toEqual(identities);
  });
});

const LIST = { limit: 5000, offset: 0 };

function allIdentityCount(): number {
  return COMMAND_IDENTITIES + SUBAGENT_IDENTITIES;
}

function subagentKeys(): string[] {
  return Array.from(
    { length: SUBAGENT_IDENTITIES },
    (_unused, index) => `explorer-${index}`
  );
}

function inventoryFixture(): InventoryFixture[] {
  const rows: InventoryFixture[] = [];
  for (let identity = 0; identity < COMMAND_IDENTITIES; identity++) {
    const key = `deploy-${identity}`;
    for (let install = 0; install < INSTALLS_PER_COMMAND; install++) {
      rows.push(
        makeInventoryRow({
          id: `c-${key}-${install}`,
          componentKind: "command",
          componentKey: key,
          name: key,
          computeTargetId: `${ORG_A}-target-${install}`,
          lastSeenAt: RECENT_SEEN_AT,
        })
      );
    }
  }
  for (const key of subagentKeys()) {
    rows.push(
      makeInventoryRow({
        id: `c-${key}`,
        componentKind: "subagent",
        componentKey: key,
        name: key,
        computeTargetId: `${ORG_A}-target-0`,
        lastSeenAt: STALE_SEEN_AT,
      })
    );
  }
  return rows;
}

function listOrg(kinds?: readonly string[]) {
  const built = buildPopulationDb({ inventory: inventoryFixture() });
  mocks.withDb.mockImplementation((callback: (client: unknown) => unknown) =>
    callback(built.db)
  );
  mocks.withDb.tx.mockImplementation((callback: (client: unknown) => unknown) =>
    callback(built.db)
  );
  return agentComponentsService.listForOrg(ORG_A, {
    ...LIST,
    ...(kinds ? { kinds: [...kinds] } : {}),
  });
}

function orphanUsageFixture(): OrphanUsageShape[] {
  const rows: OrphanUsageShape[] = [];
  const noiseSessions = 50;
  const noiseIdentities = Math.ceil(ORPHAN_ROW_CAP / noiseSessions);
  for (let identity = 0; identity < noiseIdentities; identity++) {
    for (let session = 0; session < noiseSessions; session++) {
      rows.push({
        agentSessionId: `s-noise-${identity}-${session}`,
        componentKind: "skill",
        componentKey: `noisy-skill-${identity}`,
        invocationCount: 1,
        lastInvokedAt: RECENT_SEEN_AT,
      });
    }
  }
  const extraInvocations = TOOL_INVOCATIONS - TOOL_SESSIONS;
  for (let session = 0; session < TOOL_SESSIONS; session++) {
    rows.push({
      agentSessionId: `s-tool-${session}`,
      componentKind: TOOL_KIND,
      componentKey: TOOL_KEY,
      harness: "claude",
      invocationCount: session < extraInvocations ? 2 : 1,
      firstInvokedAt: new Date("2026-02-01T00:00:00.000Z"),
      lastInvokedAt:
        session % 2 === 0
          ? new Date("2026-02-01T12:00:00.000Z")
          : new Date("2026-02-02T12:00:00.000Z"),
    });
  }
  return rows;
}

function installServiceDb(orphanRows: readonly OrphanUsageShape[]) {
  const db = buildServiceDb(
    {
      agentComponent: { findMany: vi.fn().mockResolvedValue([]) },
      agentComponentSessionUsage: {
        findMany: vi
          .fn()
          .mockImplementation(
            (args?: { where?: Record<string, unknown>; take?: number }) =>
              Promise.resolve(detailOrphanRead(orphanRows, args))
          ),
      },
    },
    orphanRows
  );
  mocks.withDb.mockImplementation((callback: (client: unknown) => unknown) =>
    callback(db)
  );
  mocks.withDb.tx.mockImplementation((callback: (client: unknown) => unknown) =>
    callback(db)
  );
}

function detailOrphanRead(
  rows: readonly OrphanUsageShape[],
  args?: { where?: Record<string, unknown>; take?: number }
) {
  const matching = rows.filter((row) => matchesOrphanWhere(row, args?.where));
  const ordered = sortByRecency(matching, (row) => row.lastInvokedAt ?? null);
  return takeRows(ordered, args?.take).map((row) => ({
    agentSessionId: row.agentSessionId,
    componentKind: row.componentKind,
    componentKey: row.componentKey,
    invocationCount: row.invocationCount,
    errorCount: row.errorCount ?? 0,
    harness: row.harness ?? null,
    firstInvokedAt: row.firstInvokedAt ?? null,
    lastInvokedAt: row.lastInvokedAt ?? null,
    componentVersionHash: null,
    definitionVersionId: null,
    gitBranch: "",
  }));
}

function findTool(response: { items: { name: string; kind: string }[] }) {
  return response.items.find(
    (item) => item.kind === TOOL_KIND && item.name === TOOL_KEY
  ) as
    | { name: string; kind: string; invocations: number; sessions: number }
    | undefined;
}
