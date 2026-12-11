import {
  AgentComponentKind,
  ComponentResolvedState,
} from "@repo/api/src/types/agent-component";
import { encodeComponentSlug } from "@repo/api/src/types/agent-component-analytics";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildComputeTarget,
  buildInventoryRow,
  buildServiceDb,
} from "@/__tests__/support/agent-components/service-db-double";
import {
  DetailUsageAggregateFailedEvent,
  detailUsageAggregateFailureThrottle,
} from "@/app/agent-components/detail-usage-failure-telemetry";
import { MAX_ORG_ORPHAN_USAGE_ROWS } from "@/app/agent-components/plugin-child-usage";
import { DETAIL_USAGE_SNAPSHOT_TX_TIMEOUT_MS } from "@/app/agent-components/service/detail-usage-identity";

const mocks = vi.hoisted(() => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  listByArtifactIds: vi.fn(),
  logError: vi.fn(),
  Prisma: { TransactionIsolationLevel: { RepeatableRead: "RepeatableRead" } },
}));

const capturedTxOptions: { isolationLevel?: string; timeout?: number }[] = [];

vi.mock("@repo/database", () => ({
  withDb: mocks.withDb,
  Prisma: mocks.Prisma,
}));

vi.mock("@repo/observability/log", () => ({
  log: { error: mocks.logError, info: vi.fn(), warn: vi.fn() },
}));

vi.mock("../../agent-sessions/service", () => ({
  agentSessionsService: { listByArtifactIds: mocks.listByArtifactIds },
}));

import { agentComponentsService } from "../service";

const ORGANIZATION_ID = "org-iss-9852";
const SKILL_KEY = "hot-skill";
const PLUGIN_KEY = "hot-pack";
const CHILD_KIND = AgentComponentKind.Command;
const CHILD_KEY = "reviewer";
const RESIDUAL_KEY = "REVİEWER";
const RESIDUAL_SESSION_ID = "session-residual";
const RESIDUAL_INVOCATIONS = 11;
const INVOCATIONS_PER_ROW = 3;
const POPULATION = MAX_ORG_ORPHAN_USAGE_ROWS + 1;
const POPULATION_INVOCATIONS = POPULATION * INVOCATIONS_PER_ROW;
const FLOOR_SESSIONS = MAX_ORG_ORPHAN_USAGE_ROWS;
const FLOOR_INVOCATIONS = FLOOR_SESSIONS * INVOCATIONS_PER_ROW;
const AGGREGATE_FAILURE_MESSAGE = "statement timeout";
const FK_SESSION_ID = "session-fk";
const FK_INVOCATIONS = 7;
const INVOKED_AT = new Date("2026-03-21T18:45:00.000Z");
const REQUEST_NOW = new Date("2026-09-11T12:00:00.000Z");

type UsageWhere = {
  componentKind?: string | { in: string[] };
  agentSessionId?: { in: string[] };
};
type GroupByArgs = {
  by: string[];
  where: UsageWhere;
  _sum?: { invocationCount: true };
};
type AggregateArgs = {
  where: UsageWhere;
  _sum?: { invocationCount: true };
  _min?: { firstInvokedAt: true };
};

function usageRow(index: number, kind: string, key: string) {
  return {
    id: `usage-${index}`,
    agentSessionId: `session-${index}`,
    agentComponentId: null,
    invocationCount: INVOCATIONS_PER_ROW,
    errorCount: 0,
    gitBranch: "",
    harness: "claude",
    componentKind: kind,
    componentKey: key,
    componentVersionHash: null,
    definitionVersionId: null,
    firstInvokedAt: INVOKED_AT,
    lastInvokedAt: INVOKED_AT,
    session: {
      artifactId: `session-${index}`,
      artifact: { organizationId: ORGANIZATION_ID },
    },
  };
}

function isSessionGroupBy(args: GroupByArgs): boolean {
  return args.by.length === 1 && args.by[0] === "agentSessionId";
}

function isIdentitySumGroupBy(args: GroupByArgs): boolean {
  return (
    args.by.length === 2 &&
    args.by[0] === "componentKind" &&
    args.by[1] === "componentKey"
  );
}

function isSessionIdentityGroupBy(args: GroupByArgs): boolean {
  return (
    args.by.length === 3 &&
    args.by[0] === "agentSessionId" &&
    args.by[1] === "componentKind" &&
    args.by[2] === "componentKey"
  );
}

function buildUsageDelegate(
  kind: string,
  key: string,
  options: {
    totalsReject?: boolean;
    rows?: number;
    fkSessions?: boolean;
    residual?: boolean;
  } = {}
) {
  const prefix = Array.from(
    { length: options.rows ?? MAX_ORG_ORPHAN_USAGE_ROWS },
    (_u, i) => usageRow(i, kind, key)
  );
  const populationSessions = Array.from(
    { length: POPULATION },
    (_u, i) => `session-${i}`
  );
  const findMany = vi.fn(async (args: { where: UsageWhere }) => {
    await Promise.resolve();
    return args.where.agentSessionId ? [] : prefix;
  });
  const aggregate = vi.fn(async (args: AggregateArgs) => {
    await Promise.resolve();
    if (options.totalsReject) {
      throw new Error(AGGREGATE_FAILURE_MESSAGE);
    }
    if (args._sum) {
      return {
        _sum: {
          invocationCount:
            POPULATION_INVOCATIONS +
            (options.residual ? RESIDUAL_INVOCATIONS : 0),
        },
      };
    }
    return {
      _min: { firstInvokedAt: INVOKED_AT },
      _max: { lastInvokedAt: INVOKED_AT },
    };
  });
  const groupBy = vi.fn(async (args: GroupByArgs) => {
    await Promise.resolve();
    const totalsShaped =
      isSessionGroupBy(args) ||
      isIdentitySumGroupBy(args) ||
      isSessionIdentityGroupBy(args);
    if (options.totalsReject && totalsShaped) {
      throw new Error(AGGREGATE_FAILURE_MESSAGE);
    }
    if (isSessionGroupBy(args)) {
      const sessions = options.residual
        ? [...populationSessions, RESIDUAL_SESSION_ID]
        : populationSessions;
      return sessions.map((agentSessionId) => ({ agentSessionId }));
    }
    if (isIdentitySumGroupBy(args)) {
      const groups = [
        {
          componentKind: kind,
          componentKey: key,
          _sum: { invocationCount: POPULATION_INVOCATIONS },
        },
      ];
      if (options.residual) {
        groups.push({
          componentKind: kind,
          componentKey: RESIDUAL_KEY,
          _sum: { invocationCount: RESIDUAL_INVOCATIONS },
        });
      }
      return groups;
    }
    if (isSessionIdentityGroupBy(args)) {
      const groups = populationSessions.map((agentSessionId) => ({
        agentSessionId,
        componentKind: kind,
        componentKey: key,
      }));
      if (options.residual) {
        groups.push({
          agentSessionId: RESIDUAL_SESSION_ID,
          componentKind: kind,
          componentKey: RESIDUAL_KEY,
        });
      }
      return groups;
    }
    return options.fkSessions
      ? [
          {
            agentComponentId: "inv-skill",
            componentKind: kind,
            componentKey: key,
            agentSessionId: FK_SESSION_ID,
            gitBranch: "",
            harness: "claude",
            _sum: { invocationCount: FK_INVOCATIONS, errorCount: 0 },
            _max: { lastInvokedAt: INVOKED_AT },
          },
        ]
      : [];
  });
  return { findMany, aggregate, groupBy };
}

function childUsageReads(
  findMany: ReturnType<typeof buildUsageDelegate>["findMany"]
) {
  return findMany.mock.calls.filter(
    ([args]) =>
      typeof args.where.componentKind === "object" &&
      args.where.componentKind !== null &&
      "in" in args.where.componentKind
  );
}

function totalsReads(usage: ReturnType<typeof buildUsageDelegate>) {
  return {
    sumWheres: [
      ...usage.aggregate.mock.calls
        .filter(([args]) => args._sum)
        .map(([args]) => args.where),
      ...usage.groupBy.mock.calls
        .filter(([args]) => isIdentitySumGroupBy(args))
        .map(([args]) => args.where),
    ],
    sessionGroups: usage.groupBy.mock.calls.filter(([args]) =>
      isSessionGroupBy(args)
    ),
  };
}

function pluginInventoryFindMany() {
  return vi.fn(async (args: { where: { packId?: unknown } }) => {
    await Promise.resolve();
    if (args.where.packId) {
      return [
        {
          id: "inv-child",
          componentKind: CHILD_KIND,
          componentKey: CHILD_KEY,
          packId: PLUGIN_KEY,
        },
      ];
    }
    return [inventoryRow(AgentComponentKind.Plugin, PLUGIN_KEY, "inv-plugin")];
  });
}

function installClients(db: unknown, snapshot: unknown = db) {
  mocks.withDb.mockImplementation((callback: (client: unknown) => unknown) =>
    callback(db)
  );
  mocks.withDb.tx.mockImplementation(
    (
      callback: (client: unknown) => unknown,
      options?: { isolationLevel?: string; timeout?: number }
    ) => {
      capturedTxOptions.push(options ?? {});
      return callback(snapshot);
    }
  );
}

function inventoryRow(kind: string, key: string, id: string) {
  return buildInventoryRow({
    id,
    componentKind: kind,
    componentKey: key,
    externalComponentId: `${kind}::${key}`,
    name: key,
    resolvedState: ComponentResolvedState.Unresolved,
    variantsTruncated: false,
    variantsTruncatedReason: null,
    computeTarget: buildComputeTarget("target-1", "user-1"),
  });
}

describe("component detail totals past the usage-row cap (ISS-9852)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    capturedTxOptions.length = 0;
    mocks.listByArtifactIds.mockResolvedValue([]);
    detailUsageAggregateFailureThrottle.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("orphan-only: states the whole population, not the retained prefix", async () => {
    const usage = buildUsageDelegate(AgentComponentKind.Skill, SKILL_KEY);
    installClients(buildServiceDb({ agentComponentSessionUsage: usage }));

    const detail = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      encodeComponentSlug(AgentComponentKind.Skill, SKILL_KEY, null)
    );

    expect(detail?.invocations).toBe(POPULATION_INVOCATIONS);
    expect(detail?.sessions).toBe(POPULATION);
    expect(detail?.invocations).not.toBe(FLOOR_INVOCATIONS);
    expect(detail?.sessions).not.toBe(FLOOR_SESSIONS);
    const sums = usage.aggregate.mock.calls.filter(([args]) => args._sum);
    expect(sums).toHaveLength(1);
    expect(sums[0][0].where).toHaveProperty("OR");
  });

  it("orphan-only: keeps the folded floor, not a 500, when the totals read rejects", async () => {
    const usage = buildUsageDelegate(AgentComponentKind.Skill, SKILL_KEY, {
      totalsReject: true,
    });
    installClients(buildServiceDb({ agentComponentSessionUsage: usage }));

    const detail = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      encodeComponentSlug(AgentComponentKind.Skill, SKILL_KEY, null)
    );

    expect(detail).not.toBeNull();
    expect(detail?.invocations).toBe(FLOOR_INVOCATIONS);
    expect(detail?.sessions).toBe(FLOOR_SESSIONS);
    expect(mocks.logError).toHaveBeenCalledWith(
      DetailUsageAggregateFailedEvent.Totals,
      expect.objectContaining({
        error: AGGREGATE_FAILURE_MESSAGE,
        kind: AgentComponentKind.Skill,
        organizationId: ORGANIZATION_ID,
      })
    );
  });

  it("orphan-only: emits one totals failure event per org and window, not one per request", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(REQUEST_NOW);
    const usage = buildUsageDelegate(AgentComponentKind.Skill, SKILL_KEY, {
      totalsReject: true,
    });
    installClients(buildServiceDb({ agentComponentSessionUsage: usage }));
    const slug = encodeComponentSlug(AgentComponentKind.Skill, SKILL_KEY, null);

    await agentComponentsService.getDetailForOrg(ORGANIZATION_ID, slug);
    const repeat = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      slug
    );

    expect(repeat?.invocations).toBe(FLOOR_INVOCATIONS);
    expect(
      mocks.logError.mock.calls.filter(
        ([event]) => event === DetailUsageAggregateFailedEvent.Totals
      )
    ).toHaveLength(1);
  });

  it("inventory-present: folds the orphan lane's whole population into the FK totals", async () => {
    const usage = buildUsageDelegate(AgentComponentKind.Skill, SKILL_KEY, {
      fkSessions: true,
    });
    installClients(
      buildServiceDb({
        agentComponent: {
          findMany: vi
            .fn()
            .mockResolvedValue([
              inventoryRow(AgentComponentKind.Skill, SKILL_KEY, "inv-skill"),
            ]),
        },
        agentComponentSessionUsage: usage,
      })
    );

    const detail = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      encodeComponentSlug(AgentComponentKind.Skill, SKILL_KEY, null)
    );

    expect(detail?.id).toBe("inv-skill");
    expect(detail?.invocations).toBe(POPULATION_INVOCATIONS + FK_INVOCATIONS);
    expect(detail?.sessions).toBe(POPULATION + 1);
  });

  it("plugin: states its children's whole population, not the retained prefix", async () => {
    const usage = buildUsageDelegate(CHILD_KIND, CHILD_KEY);
    installClients(
      buildServiceDb({
        agentComponent: { findMany: pluginInventoryFindMany() },
        agentComponentSessionUsage: usage,
      })
    );

    const detail = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      encodeComponentSlug(AgentComponentKind.Plugin, PLUGIN_KEY, null)
    );

    expect(detail?.id).toBe("inv-plugin");
    expect(detail?.invocations).toBe(POPULATION_INVOCATIONS);
    expect(detail?.sessions).toBe(POPULATION);
    const childReads = usage.findMany.mock.calls.filter(
      ([args]) => !args.where.agentSessionId
    );
    expect(totalsReads(usage).sumWheres).toEqual(
      childReads.map(([args]) => args.where)
    );
    expect(
      usage.groupBy.mock.calls.filter(([args]) =>
        isSessionIdentityGroupBy(args)
      )
    ).toHaveLength(0);
  });

  it("plugin: drops a spelling the identity re-match rejects from the totals", async () => {
    const usage = buildUsageDelegate(CHILD_KIND, CHILD_KEY, { residual: true });
    installClients(
      buildServiceDb({
        agentComponent: { findMany: pluginInventoryFindMany() },
        agentComponentSessionUsage: usage,
      })
    );

    const detail = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      encodeComponentSlug(AgentComponentKind.Plugin, PLUGIN_KEY, null)
    );

    expect(detail?.invocations).toBe(POPULATION_INVOCATIONS);
    expect(detail?.sessions).toBe(POPULATION);
    expect(
      usage.groupBy.mock.calls.filter(([args]) =>
        isSessionIdentityGroupBy(args)
      )
    ).toHaveLength(1);
  });

  it("issues no totals read when no lane hit its cap", async () => {
    const usage = buildUsageDelegate(AgentComponentKind.Skill, SKILL_KEY, {
      rows: 3,
    });
    installClients(buildServiceDb({ agentComponentSessionUsage: usage }));

    const detail = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      encodeComponentSlug(AgentComponentKind.Skill, SKILL_KEY, null)
    );

    expect(detail?.invocations).toBe(3 * INVOCATIONS_PER_ROW);
    expect(detail?.sessions).toBe(3);
    const { sumWheres, sessionGroups } = totalsReads(usage);
    expect(sumWheres).toHaveLength(0);
    expect(sessionGroups).toHaveLength(0);
  });

  it("declares a sampled cohort when the orphan lane hit its cap", async () => {
    const usage = buildUsageDelegate(AgentComponentKind.Skill, SKILL_KEY);
    installClients(buildServiceDb({ agentComponentSessionUsage: usage }));

    const detail = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      encodeComponentSlug(AgentComponentKind.Skill, SKILL_KEY, null)
    );

    expect(detail?.mergedPrsTruncated).toBe(true);
  });

  it("still declares a sampled cohort when the totals read rejects", async () => {
    const usage = buildUsageDelegate(AgentComponentKind.Skill, SKILL_KEY, {
      totalsReject: true,
    });
    installClients(buildServiceDb({ agentComponentSessionUsage: usage }));

    const detail = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      encodeComponentSlug(AgentComponentKind.Skill, SKILL_KEY, null)
    );

    expect(detail?.invocations).toBe(FLOOR_INVOCATIONS);
    expect(detail?.mergedPrsTruncated).toBe(true);
  });

  it("declares a sampled cohort on the inventory-present arm too", async () => {
    installClients(
      buildServiceDb({
        agentComponent: {
          findMany: vi
            .fn()
            .mockResolvedValue([
              inventoryRow(AgentComponentKind.Skill, SKILL_KEY, "inv-skill"),
            ]),
        },
        agentComponentSessionUsage: buildUsageDelegate(
          AgentComponentKind.Skill,
          SKILL_KEY,
          { fkSessions: true }
        ),
      })
    );

    const detail = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      encodeComponentSlug(AgentComponentKind.Skill, SKILL_KEY, null)
    );

    expect(detail?.id).toBe("inv-skill");
    expect(detail?.mergedPrsTruncated).toBe(true);
  });

  it("declares a sampled cohort when the plugin's child lane hit its cap", async () => {
    installClients(
      buildServiceDb({
        agentComponent: { findMany: pluginInventoryFindMany() },
        agentComponentSessionUsage: buildUsageDelegate(CHILD_KIND, CHILD_KEY),
      })
    );

    const detail = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      encodeComponentSlug(AgentComponentKind.Plugin, PLUGIN_KEY, null)
    );

    expect(detail?.mergedPrsTruncated).toBe(true);
  });

  it("still declares a sampled cohort when the plugin totals read rejects", async () => {
    installClients(
      buildServiceDb({
        agentComponent: { findMany: pluginInventoryFindMany() },
        agentComponentSessionUsage: buildUsageDelegate(CHILD_KIND, CHILD_KEY, {
          totalsReject: true,
        }),
      })
    );

    const detail = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      encodeComponentSlug(AgentComponentKind.Plugin, PLUGIN_KEY, null)
    );

    expect(detail?.invocations).toBe(FLOOR_INVOCATIONS);
    expect(detail?.mergedPrsTruncated).toBe(true);
  });

  it("declares no sample when no lane hit its cap", async () => {
    const usage = buildUsageDelegate(AgentComponentKind.Skill, SKILL_KEY, {
      rows: 3,
    });
    installClients(buildServiceDb({ agentComponentSessionUsage: usage }));

    const detail = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      encodeComponentSlug(AgentComponentKind.Skill, SKILL_KEY, null)
    );

    expect(detail?.mergedPrsTruncated).toBe(false);
  });

  it("keeps the LOC/cost fan-out on the sample when the cards read the population", async () => {
    const usage = buildUsageDelegate(AgentComponentKind.Skill, SKILL_KEY);
    const sessionDetailFindMany = vi.fn(
      async (_args: { where: { artifactId?: { in?: string[] } } }) => {
        await Promise.resolve();
        return [];
      }
    );
    installClients(
      buildServiceDb({
        agentComponent: {
          findMany: vi
            .fn()
            .mockResolvedValue([
              inventoryRow(AgentComponentKind.Skill, SKILL_KEY, "inv-skill"),
            ]),
        },
        agentComponentSessionUsage: usage,
        sessionDetail: { findMany: sessionDetailFindMany },
      })
    );

    const detail = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      encodeComponentSlug(AgentComponentKind.Skill, SKILL_KEY, null)
    );

    expect(detail?.sessions).toBe(POPULATION);
    const asked = new Set(
      sessionDetailFindMany.mock.calls.flatMap(
        ([args]) => args.where.artifactId?.in ?? []
      )
    );
    expect(asked.size).toBeLessThanOrEqual(MAX_ORG_ORPHAN_USAGE_ROWS);
    expect(asked.has(`session-${MAX_ORG_ORPHAN_USAGE_ROWS}`)).toBe(false);
  });

  it("plugin: keeps the folded floor and logs when the totals read rejects", async () => {
    const usage = buildUsageDelegate(CHILD_KIND, CHILD_KEY, {
      totalsReject: true,
    });
    installClients(
      buildServiceDb({
        agentComponent: { findMany: pluginInventoryFindMany() },
        agentComponentSessionUsage: usage,
      })
    );

    const detail = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      encodeComponentSlug(AgentComponentKind.Plugin, PLUGIN_KEY, null)
    );

    expect(detail?.invocations).toBe(FLOOR_INVOCATIONS);
    expect(detail?.sessions).toBe(FLOOR_SESSIONS);
    expect(mocks.logError).toHaveBeenCalledWith(
      DetailUsageAggregateFailedEvent.Totals,
      expect.objectContaining({
        kind: AgentComponentKind.Plugin,
        organizationId: ORGANIZATION_ID,
      })
    );
  });
  it("plugin: reads the child sample and the totals under one snapshot", async () => {
    const pooled = buildUsageDelegate(CHILD_KIND, CHILD_KEY, { rows: 0 });
    const snapshot = buildUsageDelegate(CHILD_KIND, CHILD_KEY);
    installClients(
      buildServiceDb({
        agentComponent: { findMany: pluginInventoryFindMany() },
        agentComponentSessionUsage: pooled,
      }),
      buildServiceDb({
        agentComponent: { findMany: pluginInventoryFindMany() },
        agentComponentSessionUsage: snapshot,
      })
    );

    const detail = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      encodeComponentSlug(AgentComponentKind.Plugin, PLUGIN_KEY, null)
    );

    expect(detail?.invocations).toBe(POPULATION_INVOCATIONS);
    expect(detail?.sessions).toBe(POPULATION);
    expect(childUsageReads(pooled.findMany)).toHaveLength(0);
    expect(totalsReads(pooled).sumWheres).toHaveLength(0);
    expect(childUsageReads(snapshot.findMany)).toHaveLength(1);
    expect(totalsReads(snapshot).sumWheres).toContainEqual(
      childUsageReads(snapshot.findMany)[0][0].where
    );
    expect(capturedTxOptions.length).toBeGreaterThanOrEqual(2);
    for (const options of capturedTxOptions) {
      expect(options).toEqual({
        isolationLevel: mocks.Prisma.TransactionIsolationLevel.RepeatableRead,
        timeout: DETAIL_USAGE_SNAPSHOT_TX_TIMEOUT_MS,
      });
    }
  });
});
