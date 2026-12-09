import {
  AgentComponentKind,
  ComponentResolvedState,
} from "@repo/api/src/types/agent-component";
import type {
  SyncedAgentSession,
  SyncedComponentUsage,
} from "@repo/api/src/types/agent-session";
import { PR_INT_MAX } from "@repo/api/src/types/session-artifact-link";
import type { Prisma } from "@repo/database";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { INDEX_KEY_MAX_BYTES } from "@/lib/index-key-projection";
import { persistSessionComponentUsage } from "./component-usage";
import type { AgentSessionUpsertTx } from "./records";

const COMPUTE_TARGET_ID = "019fa000-0000-7000-8000-000000000000";
const AGENT_SESSION_ID = "019fa111-1111-7111-8111-111111111111";
const USAGE_INSERT_BIND_PARAMETERS_PER_ROW = 13;
const INVOCATION_COUNT_BIND_OFFSET = 7;
const ERROR_COUNT_BIND_OFFSET = 8;

const SKILL_NAME = "deploy";
const OTHER_SKILL = "review";

function makeTx() {
  const executeRaw = vi.fn().mockResolvedValue(0);
  const queryRaw = vi.fn().mockResolvedValue([]);
  const deleteMany = vi.fn().mockResolvedValue({ count: 0 });
  const findMany = vi.fn().mockResolvedValue([]);
  const tx = {
    $executeRaw: executeRaw,
    $queryRaw: queryRaw,
    agentComponent: { findMany },
    agentComponentSessionUsage: { deleteMany },
  } as unknown as AgentSessionUpsertTx;
  return { deleteMany, executeRaw, findMany, queryRaw, tx };
}

function usage(
  overrides: Partial<SyncedComponentUsage> & { componentKey: string }
): SyncedComponentUsage {
  return {
    componentKind: AgentComponentKind.Skill,
    errorCount: 0,
    externalComponentId: null,
    firstInvokedAt: null,
    gitBranch: null,
    harness: null,
    invocations: 0,
    lastInvokedAt: null,
    ...overrides,
  } as SyncedComponentUsage;
}

function sessionWith(components: SyncedComponentUsage[]): SyncedAgentSession {
  return { components } as unknown as SyncedAgentSession;
}

function insertBindValues(executeRaw: ReturnType<typeof vi.fn>): unknown[] {
  const values: unknown[] = [];
  for (const [strings, joined] of executeRaw.mock.calls as [
    TemplateStringsArray,
    Prisma.Sql,
  ][]) {
    if (strings.join("").includes("INSERT INTO")) {
      values.push(...joined.values);
    }
  }
  return values;
}

function boundCounts(
  executeRaw: ReturnType<typeof vi.fn>,
  offset: number
): number[] {
  const values = insertBindValues(executeRaw);
  const counts: number[] = [];
  for (
    let index = offset;
    index < values.length;
    index += USAGE_INSERT_BIND_PARAMETERS_PER_ROW
  ) {
    counts.push(values[index] as number);
  }
  return counts;
}

function pruneKeepBranches(
  executeRaw: ReturnType<typeof vi.fn>
): string[] | null {
  for (const [strings, ...rest] of executeRaw.mock.calls as [
    TemplateStringsArray,
    ...unknown[],
  ][]) {
    if (
      strings.join("").includes("DELETE FROM agent_component_session_usage")
    ) {
      return rest.at(-1) as string[];
    }
  }
  return null;
}

function pruneGroupKeys(executeRaw: ReturnType<typeof vi.fn>): string[] | null {
  for (const [strings, ...rest] of executeRaw.mock.calls as [
    TemplateStringsArray,
    ...unknown[],
  ][]) {
    if (
      strings.join("").includes("DELETE FROM agent_component_session_usage")
    ) {
      return rest[2] as string[];
    }
  }
  return null;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("single-value usage counts past int4 drop their bucket (ISS-8881)", () => {
  it("drops a NOT phantom-folded row and reports its key", async () => {
    const { executeRaw, tx } = makeTx();

    const tally = await persistSessionComponentUsage(
      tx,
      COMPUTE_TARGET_ID,
      AGENT_SESSION_ID,
      sessionWith([usage({ componentKey: SKILL_NAME, invocations: 2 ** 31 })])
    );

    expect(boundCounts(executeRaw, INVOCATION_COUNT_BIND_OFFSET)).toEqual([]);
    expect(tally.droppedOverflowUsageBuckets).toEqual([SKILL_NAME]);
  });

  it("keeps every sound bucket in the same payload", async () => {
    const { executeRaw, tx } = makeTx();

    const tally = await persistSessionComponentUsage(
      tx,
      COMPUTE_TARGET_ID,
      AGENT_SESSION_ID,
      sessionWith([
        usage({ componentKey: SKILL_NAME, invocations: 2 ** 31 }),
        usage({ componentKey: OTHER_SKILL, errorCount: 3, invocations: 42 }),
      ])
    );

    expect(boundCounts(executeRaw, INVOCATION_COUNT_BIND_OFFSET)).toEqual([42]);
    expect(boundCounts(executeRaw, ERROR_COUNT_BIND_OFFSET)).toEqual([3]);
    expect(tally.droppedOverflowUsageBuckets).toEqual([SKILL_NAME]);
  });

  it("stores the exact int4 ceiling and the value below it", async () => {
    const { executeRaw, tx } = makeTx();

    const tally = await persistSessionComponentUsage(
      tx,
      COMPUTE_TARGET_ID,
      AGENT_SESSION_ID,
      sessionWith([
        usage({ componentKey: SKILL_NAME, invocations: PR_INT_MAX }),
        usage({ componentKey: OTHER_SKILL, invocations: PR_INT_MAX - 1 }),
      ])
    );

    expect(boundCounts(executeRaw, INVOCATION_COUNT_BIND_OFFSET)).toEqual([
      PR_INT_MAX,
      PR_INT_MAX - 1,
    ]);
    expect(tally.droppedOverflowUsageBuckets).toEqual([]);
  });

  it.each([
    ["one past the ceiling", PR_INT_MAX + 1],
    ["negative", -1],
    ["fractional", 1.5],
    ["infinite", Number.POSITIVE_INFINITY],
    ["NaN", Number.NaN],
  ])("drops a %s invocation count", async (_label, invocations) => {
    const { executeRaw, tx } = makeTx();

    const tally = await persistSessionComponentUsage(
      tx,
      COMPUTE_TARGET_ID,
      AGENT_SESSION_ID,
      sessionWith([usage({ componentKey: SKILL_NAME, invocations })])
    );

    expect(boundCounts(executeRaw, INVOCATION_COUNT_BIND_OFFSET)).toEqual([]);
    expect(tally.droppedOverflowUsageBuckets).toEqual([SKILL_NAME]);
  });

  it("screens errorCount as well as invocations", async () => {
    const { executeRaw, tx } = makeTx();

    const tally = await persistSessionComponentUsage(
      tx,
      COMPUTE_TARGET_ID,
      AGENT_SESSION_ID,
      sessionWith([
        usage({
          componentKey: SKILL_NAME,
          errorCount: 2 ** 31,
          invocations: 1,
        }),
      ])
    );

    expect(boundCounts(executeRaw, ERROR_COUNT_BIND_OFFSET)).toEqual([]);
    expect(tally.droppedOverflowUsageBuckets).toEqual([SKILL_NAME]);
  });

  it("never stores the ceiling in place of an unstorable count", async () => {
    const { executeRaw, tx } = makeTx();

    await persistSessionComponentUsage(
      tx,
      COMPUTE_TARGET_ID,
      AGENT_SESSION_ID,
      sessionWith([usage({ componentKey: SKILL_NAME, invocations: 2 ** 31 })])
    );

    expect(insertBindValues(executeRaw)).not.toContain(PR_INT_MAX);
  });

  it("reports the RAW component key even when the projection rewrites it", async () => {
    const longKey = "k".repeat(INDEX_KEY_MAX_BYTES + 1);
    const { tx } = makeTx();

    const tally = await persistSessionComponentUsage(
      tx,
      COMPUTE_TARGET_ID,
      AGENT_SESSION_ID,
      sessionWith([usage({ componentKey: longKey, invocations: 2 ** 31 })])
    );

    expect(tally.droppedOverflowUsageBuckets).toEqual([longKey]);
  });

  it("leaves a sibling branch's stored row in the prune keep-set", async () => {
    const { executeRaw, tx } = makeTx();

    await persistSessionComponentUsage(
      tx,
      COMPUTE_TARGET_ID,
      AGENT_SESSION_ID,
      sessionWith([
        usage({
          componentKey: SKILL_NAME,
          gitBranch: "feat/a",
          invocations: 7,
        }),
        usage({
          componentKey: SKILL_NAME,
          gitBranch: "feat/b",
          invocations: 2 ** 31,
        }),
      ])
    );

    expect(pruneKeepBranches(executeRaw)).toEqual(
      expect.arrayContaining(["feat/a", "feat/b"])
    );
    expect(boundCounts(executeRaw, INVOCATION_COUNT_BIND_OFFSET)).toEqual([7]);
  });

  it("withholds a dropped bucket's legacy group from the prune", async () => {
    const longKey = "k".repeat(INDEX_KEY_MAX_BYTES + 1);
    const { executeRaw, tx } = makeTx();

    await persistSessionComponentUsage(
      tx,
      COMPUTE_TARGET_ID,
      AGENT_SESSION_ID,
      sessionWith([usage({ componentKey: longKey, invocations: 2 ** 31 })])
    );

    expect(pruneGroupKeys(executeRaw) ?? []).not.toContain(longKey);
  });

  it("withholds a legacy group whose sibling branch was dropped", async () => {
    const longKey = "k".repeat(INDEX_KEY_MAX_BYTES + 1);
    const { executeRaw, tx } = makeTx();

    await persistSessionComponentUsage(
      tx,
      COMPUTE_TARGET_ID,
      AGENT_SESSION_ID,
      sessionWith([
        usage({ componentKey: longKey, gitBranch: "feat/a", invocations: 7 }),
        usage({
          componentKey: longKey,
          gitBranch: "feat/b",
          invocations: 2 ** 31,
        }),
      ])
    );

    expect(pruneGroupKeys(executeRaw) ?? []).not.toContain(longKey);
    expect(boundCounts(executeRaw, INVOCATION_COUNT_BIND_OFFSET)).toEqual([7]);
  });

  it("keeps a legacy group whose every claimed branch is storable", async () => {
    const longKey = "k".repeat(INDEX_KEY_MAX_BYTES + 1);
    const { executeRaw, tx } = makeTx();

    await persistSessionComponentUsage(
      tx,
      COMPUTE_TARGET_ID,
      AGENT_SESSION_ID,
      sessionWith([
        usage({ componentKey: longKey, gitBranch: "feat/a", invocations: 7 }),
        usage({ componentKey: longKey, gitBranch: "feat/b", invocations: 9 }),
      ])
    );

    expect(pruneGroupKeys(executeRaw) ?? []).toContain(longKey);
  });

  it("writes nothing and reports nothing for an all-sound payload", async () => {
    const { executeRaw, tx } = makeTx();

    const tally = await persistSessionComponentUsage(
      tx,
      COMPUTE_TARGET_ID,
      AGENT_SESSION_ID,
      sessionWith([
        usage({ componentKey: SKILL_NAME, errorCount: 1, invocations: 5 }),
      ])
    );

    expect(boundCounts(executeRaw, INVOCATION_COUNT_BIND_OFFSET)).toEqual([5]);
    expect(tally.droppedOverflowUsageBuckets).toEqual([]);
  });
});

describe("the phantom-fold arm still resolves through the same check", () => {
  it("keeps a merged sum that fits", async () => {
    const findManyRows = [
      {
        componentKey: SKILL_NAME,
        componentKind: AgentComponentKind.Skill,
        content: null,
        externalComponentId: "ext-skill-deploy",
        id: "skill-row-1",
        resolvedState: ComponentResolvedState.Resolved,
      },
    ];
    const { executeRaw, findMany, queryRaw, tx } = makeTx();
    findMany.mockResolvedValue(findManyRows);
    queryRaw.mockResolvedValue([
      {
        componentKind: AgentComponentKind.Skill,
        externalComponentId: "ext-skill-deploy",
        id: "skill-row-1",
      },
    ]);

    const tally = await persistSessionComponentUsage(
      tx,
      COMPUTE_TARGET_ID,
      AGENT_SESSION_ID,
      sessionWith([
        usage({ componentKey: SKILL_NAME, invocations: 4 }),
        usage({
          componentKey: `/${SKILL_NAME}`,
          componentKind: AgentComponentKind.Command,
          invocations: 6,
        }),
      ])
    );

    expect(boundCounts(executeRaw, INVOCATION_COUNT_BIND_OFFSET)).toEqual([10]);
    expect(tally.droppedOverflowUsageBuckets).toEqual([]);
  });
});
