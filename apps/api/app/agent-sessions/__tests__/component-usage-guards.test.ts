import {
  AgentComponentKind,
  ComponentResolvedState,
} from "@repo/api/src/types/agent-component";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildComponentUsage,
  buildPayload,
  buildSyncedSession,
  buildUpsertSessionsContext,
  createInstallDb,
  usageUpsertCreates,
} from "@/__tests__/support/agent-sessions/component-usage-sync.test-harness";

const mocks = vi.hoisted(() => ({
  dbNull: Symbol("db-null"),
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  emitTelemetryMetric: vi.fn(),
}));

function sqlTag(
  strings: TemplateStringsArray | readonly string[],
  ...expressions: unknown[]
): { strings: string[]; values: unknown[] } {
  return {
    strings: [...strings],
    values: expressions.flatMap((expression) =>
      expression && Array.isArray((expression as { values?: unknown[] }).values)
        ? (expression as { values: unknown[] }).values
        : [expression]
    ),
  };
}

function sqlJoin(fragments: readonly unknown[]): { values: unknown[] } {
  return {
    values: fragments.flatMap((fragment) =>
      fragment && Array.isArray((fragment as { values?: unknown[] }).values)
        ? (fragment as { values: unknown[] }).values
        : [fragment]
    ),
  };
}

vi.mock("@repo/database", () => ({
  ArtifactSubtype: { FEATURE: "FEATURE", ISSUE: "ISSUE" },
  ArtifactType: {
    DOCUMENT: "DOCUMENT",
    BRANCH: "BRANCH",
    DEPLOYMENT: "DEPLOYMENT",
    SESSION: "SESSION",
  },
  GitHubInstallationStatus: {
    ACTIVE: "ACTIVE",
  },
  Prisma: {
    DbNull: mocks.dbNull,
    sql: sqlTag,
    join: sqlJoin,
  },
  withDb: mocks.withDb,
}));

vi.mock("@repo/observability/telemetry/metrics", () => ({
  emitTelemetryMetric: mocks.emitTelemetryMetric,
}));

import { agentSessionsService } from "../service";

const installDb = createInstallDb(mocks.withDb);

const INADMISSIBLE_COMMAND_KEY = "/...";
const NEIGHBOUR_KEY = "neighbour-skill";
const NEIGHBOUR_INVOCATIONS = 3;
const SKILL_KEY = "review";
const PHANTOM_KEY = "/review";
const SKILL_EXTERNAL_ID = "skill::review";
const SKILL_COMPONENT_ID = "skill-component-uuid";
const GENUINE_KEY = "/deploy";

function neighbourSession() {
  return buildSyncedSession({
    components: [
      buildComponentUsage({
        componentKey: NEIGHBOUR_KEY,
        externalComponentId: null,
        invocations: NEIGHBOUR_INVOCATIONS,
      }),
    ],
    externalSessionId: "ext-sess-neighbour",
  });
}

function guardedSession(components: unknown) {
  return buildSyncedSession({
    ...(components === undefined ? {} : { components: components as never }),
    externalSessionId: "ext-sess-guarded",
  });
}

function pruneTargets(deleteMany: ReturnType<typeof vi.fn>) {
  return (deleteMany.mock.calls as [{ where: { OR?: unknown[] } }][]).map(
    ([args]) => args.where.OR
  );
}

describe("persistSessionComponentUsage — ISS-6659 early-return guards", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns before the prune when components is absent, and still persists a sibling session's usage", async () => {
    const usageUpsert = vi.fn().mockResolvedValue({});
    const usageDeleteMany = vi.fn().mockResolvedValue({ count: 0 });
    installDb({
      agentComponentSessionUsage: {
        deleteMany: usageDeleteMany,
        upsert: usageUpsert,
      },
    });

    await agentSessionsService.upsertSessions(
      buildUpsertSessionsContext(),
      buildPayload([guardedSession(undefined), neighbourSession()])
    );

    expect(usageUpsertCreates(usageUpsert)).toEqual([
      expect.objectContaining({
        componentKey: NEIGHBOUR_KEY,
        invocationCount: NEIGHBOUR_INVOCATIONS,
      }),
    ]);
    expect(pruneTargets(usageDeleteMany)).toEqual([
      [
        expect.objectContaining({
          componentKey: NEIGHBOUR_KEY,
          componentKind: AgentComponentKind.Skill,
        }),
      ],
    ]);
  });

  it("returns before the prune when components is empty, and still persists a sibling session's usage", async () => {
    const usageUpsert = vi.fn().mockResolvedValue({});
    const usageDeleteMany = vi.fn().mockResolvedValue({ count: 0 });
    installDb({
      agentComponentSessionUsage: {
        deleteMany: usageDeleteMany,
        upsert: usageUpsert,
      },
    });

    await agentSessionsService.upsertSessions(
      buildUpsertSessionsContext(),
      buildPayload([guardedSession([]), neighbourSession()])
    );

    expect(usageUpsertCreates(usageUpsert)).toEqual([
      expect.objectContaining({
        componentKey: NEIGHBOUR_KEY,
        invocationCount: NEIGHBOUR_INVOCATIONS,
      }),
    ]);
    expect(pruneTargets(usageDeleteMany)).toHaveLength(1);
  });

  it("returns before the prune when every reported row is an inadmissible command key, and still persists a sibling session's usage", async () => {
    const usageUpsert = vi.fn().mockResolvedValue({});
    const usageDeleteMany = vi.fn().mockResolvedValue({ count: 0 });
    installDb({
      agentComponentSessionUsage: {
        deleteMany: usageDeleteMany,
        upsert: usageUpsert,
      },
    });

    await agentSessionsService.upsertSessions(
      buildUpsertSessionsContext(),
      buildPayload([
        guardedSession([
          buildComponentUsage({
            componentKey: INADMISSIBLE_COMMAND_KEY,
            componentKind: AgentComponentKind.Command,
            externalComponentId: null,
            invocations: 2,
          }),
        ]),
        neighbourSession(),
      ])
    );

    expect(usageUpsertCreates(usageUpsert)).toEqual([
      expect.objectContaining({
        componentKey: NEIGHBOUR_KEY,
        invocationCount: NEIGHBOUR_INVOCATIONS,
      }),
    ]);
    expect(pruneTargets(usageDeleteMany)).toHaveLength(1);
  });

  it("drops only the inadmissible command row when an admissible row shares the same session", async () => {
    const usageUpsert = vi.fn().mockResolvedValue({});
    installDb({
      agentComponentSessionUsage: { upsert: usageUpsert },
    });

    await agentSessionsService.upsertSessions(
      buildUpsertSessionsContext(),
      buildPayload([
        guardedSession([
          buildComponentUsage({
            componentKey: INADMISSIBLE_COMMAND_KEY,
            componentKind: AgentComponentKind.Command,
            externalComponentId: null,
            invocations: 2,
          }),
          buildComponentUsage({
            componentKey: NEIGHBOUR_KEY,
            externalComponentId: null,
            invocations: NEIGHBOUR_INVOCATIONS,
          }),
        ]),
      ])
    );

    expect(usageUpsertCreates(usageUpsert)).toEqual([
      expect.objectContaining({
        componentKey: NEIGHBOUR_KEY,
        invocationCount: NEIGHBOUR_INVOCATIONS,
      }),
    ]);
  });
});

describe("persistSessionComponentUsage — ISS-6659 skill-shadow fold", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("elides the phantom-rollup deleteMany entirely for a genuine slash command", async () => {
    const usageDeleteMany = vi.fn().mockResolvedValue({ count: 0 });
    installDb({
      agentComponent: {
        findMany: vi
          .fn()
          .mockResolvedValueOnce([
            {
              componentKey: "deploy",
              componentKind: AgentComponentKind.Skill,
              externalComponentId: "skill::deploy",
              id: "skill-deploy-uuid",
            },
            {
              componentKey: GENUINE_KEY,
              componentKind: AgentComponentKind.Command,
              content: null,
              externalComponentId: "command::/deploy",
              id: "command-deploy-uuid",
              resolvedState: ComponentResolvedState.Resolved,
            },
          ])
          .mockResolvedValueOnce([]),
      },
      agentComponentSessionUsage: {
        deleteMany: usageDeleteMany,
        upsert: vi.fn().mockResolvedValue({}),
      },
    });

    await agentSessionsService.upsertSessions(
      buildUpsertSessionsContext(),
      buildPayload([
        buildSyncedSession({
          components: [
            buildComponentUsage({
              componentKey: GENUINE_KEY,
              componentKind: AgentComponentKind.Command,
              externalComponentId: "command::/deploy",
              invocations: 2,
            }),
          ],
        }),
      ])
    );

    const deleteCalls = usageDeleteMany.mock.calls as [
      { where: { componentKind?: string } },
    ][];
    expect(
      deleteCalls.filter(
        ([args]) => args.where.componentKind === AgentComponentKind.Command
      )
    ).toEqual([]);
    expect(deleteCalls).toHaveLength(1);
  });

  it("re-points a phantom into its own branch bucket without absorbing a same-skill neighbour on another branch", async () => {
    const usageUpsert = vi.fn().mockResolvedValue({});
    installDb({
      agentComponent: {
        findMany: vi
          .fn()
          .mockResolvedValueOnce([
            {
              componentKey: SKILL_KEY,
              componentKind: AgentComponentKind.Skill,
              externalComponentId: SKILL_EXTERNAL_ID,
              id: SKILL_COMPONENT_ID,
            },
          ])
          .mockResolvedValueOnce([
            {
              componentKind: AgentComponentKind.Skill,
              externalComponentId: SKILL_EXTERNAL_ID,
              id: SKILL_COMPONENT_ID,
            },
          ]),
      },
      agentComponentSessionUsage: { upsert: usageUpsert },
    });

    await agentSessionsService.upsertSessions(
      buildUpsertSessionsContext(),
      buildPayload([
        buildSyncedSession({
          components: [
            buildComponentUsage({
              componentKey: SKILL_KEY,
              componentKind: AgentComponentKind.Skill,
              externalComponentId: SKILL_EXTERNAL_ID,
              gitBranch: "feat/a",
              invocations: 9,
            }),
            buildComponentUsage({
              componentKey: PHANTOM_KEY,
              componentKind: AgentComponentKind.Command,
              externalComponentId: "command::/review",
              gitBranch: "feat/b",
              invocations: 4,
            }),
          ],
        }),
      ])
    );

    expect(usageUpsertCreates(usageUpsert)).toEqual([
      expect.objectContaining({
        agentComponentId: SKILL_COMPONENT_ID,
        componentKey: SKILL_KEY,
        componentKind: AgentComponentKind.Skill,
        gitBranch: "feat/a",
        invocationCount: 9,
      }),
      expect.objectContaining({
        agentComponentId: SKILL_COMPONENT_ID,
        componentKey: SKILL_KEY,
        componentKind: AgentComponentKind.Skill,
        gitBranch: "feat/b",
        invocationCount: 4,
      }),
    ]);
  });
});

describe("persistSessionComponentUsage — ISS-14345 twin-reference lock", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("takes the org's shared twin-reference lock for a session that reports usage, and not for one that reports none", async () => {
    const db = installDb({
      agentComponentSessionUsage: {
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
        upsert: vi.fn().mockResolvedValue({}),
      },
    });
    const context = buildUpsertSessionsContext();

    await agentSessionsService.upsertSessions(
      context,
      buildPayload([guardedSession(undefined), neighbourSession()])
    );

    const executeRaw = db.$executeRaw as ReturnType<typeof vi.fn>;
    const lockCalls = executeRaw.mock.calls.filter(([strings]) =>
      [...(strings as readonly string[])]
        .join("")
        .includes("pg_advisory_xact_lock_shared")
    );
    expect(lockCalls).toHaveLength(1);
    expect(lockCalls[0]?.slice(1)).toContain(context.organizationId);
  });
});
