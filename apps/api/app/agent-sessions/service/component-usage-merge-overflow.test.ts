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
import { persistSessionComponentUsage } from "./component-usage";
import type { AgentSessionUpsertTx } from "./records";

const COMPUTE_TARGET_ID = "019fa000-0000-7000-8000-000000000000";
const AGENT_SESSION_ID = "019fa111-1111-7111-8111-111111111111";
const USAGE_INSERT_BIND_PARAMETERS_PER_ROW = 13;
const INVOCATION_COUNT_BIND_OFFSET = 7;
const ERROR_COUNT_BIND_OFFSET = 8;

const SKILL_NAME = "deploy";
const SLASH_KEY = `/${SKILL_NAME}`;

function makeTx() {
  const executeRaw = vi.fn().mockResolvedValue(0);
  const queryRaw = vi.fn().mockResolvedValue([
    {
      componentKind: AgentComponentKind.Skill,
      externalComponentId: "ext-skill-deploy",
      id: "skill-row-1",
    },
  ]);
  const deleteMany = vi.fn().mockResolvedValue({ count: 0 });
  const findMany = vi.fn().mockResolvedValue([
    {
      componentKey: SKILL_NAME,
      componentKind: AgentComponentKind.Skill,
      content: null,
      externalComponentId: "ext-skill-deploy",
      id: "skill-row-1",
      resolvedState: ComponentResolvedState.Resolved,
    },
  ]);
  const tx = {
    $executeRaw: executeRaw,
    $queryRaw: queryRaw,
    agentComponent: { findMany },
    agentComponentSessionUsage: { deleteMany },
  } as unknown as AgentSessionUpsertTx;
  return { deleteMany, executeRaw, findMany, queryRaw, tx };
}

function usage(
  overrides: Partial<SyncedComponentUsage> & {
    componentKind: string;
    componentKey: string;
  }
): SyncedComponentUsage {
  return {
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

describe("phantom-fold usage sums that overflow int4 drop their bucket (ISS-8330)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("drops the bucket instead of binding a value int4 refuses", async () => {
    const { tx, executeRaw } = makeTx();

    const tally = await persistSessionComponentUsage(
      tx,
      COMPUTE_TARGET_ID,
      AGENT_SESSION_ID,
      sessionWith([
        usage({
          componentKind: AgentComponentKind.Skill,
          componentKey: SKILL_NAME,
          invocations: PR_INT_MAX - 10,
          errorCount: PR_INT_MAX - 10,
        }),
        usage({
          componentKind: AgentComponentKind.Command,
          componentKey: SLASH_KEY,
          invocations: 100,
          errorCount: 100,
        }),
      ])
    );

    expect(boundCounts(executeRaw, INVOCATION_COUNT_BIND_OFFSET)).toEqual([]);
    expect(boundCounts(executeRaw, ERROR_COUNT_BIND_OFFSET)).toEqual([]);
    expect(tally.droppedOverflowUsageBuckets).toEqual([SKILL_NAME]);
  });

  it("drops ONLY the overflowed bucket — the session's other components still persist", async () => {
    const { tx, executeRaw } = makeTx();

    const tally = await persistSessionComponentUsage(
      tx,
      COMPUTE_TARGET_ID,
      AGENT_SESSION_ID,
      sessionWith([
        usage({
          componentKind: AgentComponentKind.Skill,
          componentKey: SKILL_NAME,
          invocations: PR_INT_MAX - 10,
          errorCount: 0,
        }),
        usage({
          componentKind: AgentComponentKind.Command,
          componentKey: SLASH_KEY,
          invocations: 100,
          errorCount: 0,
        }),
        usage({
          componentKind: AgentComponentKind.Skill,
          componentKey: "unaffected",
          invocations: 42,
          errorCount: 3,
        }),
      ])
    );

    expect(boundCounts(executeRaw, INVOCATION_COUNT_BIND_OFFSET)).toEqual([42]);
    expect(boundCounts(executeRaw, ERROR_COUNT_BIND_OFFSET)).toEqual([3]);
    expect(tally.droppedOverflowUsageBuckets).toEqual([SKILL_NAME]);
  });

  it("leaves a merged sum that fits int4 exactly as summed", async () => {
    const { tx, executeRaw } = makeTx();

    const tally = await persistSessionComponentUsage(
      tx,
      COMPUTE_TARGET_ID,
      AGENT_SESSION_ID,
      sessionWith([
        usage({
          componentKind: AgentComponentKind.Skill,
          componentKey: SKILL_NAME,
          invocations: 7,
          errorCount: 2,
        }),
        usage({
          componentKind: AgentComponentKind.Command,
          componentKey: SLASH_KEY,
          invocations: 5,
          errorCount: 3,
        }),
      ])
    );

    expect(boundCounts(executeRaw, INVOCATION_COUNT_BIND_OFFSET)).toEqual([12]);
    expect(boundCounts(executeRaw, ERROR_COUNT_BIND_OFFSET)).toEqual([5]);
    expect(tally.droppedOverflowUsageBuckets).toEqual([]);
  });
});
