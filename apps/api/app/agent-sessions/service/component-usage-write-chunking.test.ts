import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import {
  MAX_SYNCED_COMPONENT_USAGE,
  type SyncedAgentSession,
  type SyncedComponentUsage,
} from "@repo/api/src/types/agent-session";
import { Prisma } from "@repo/database";
import { describe, expect, it, vi } from "vitest";
import { POSTGRES_MAX_BIND_PARAMETERS } from "@/lib/postgres-bind-parameters";
import { persistSessionComponentUsage } from "./component-usage";
import type { AgentSessionUpsertTx } from "./records";

const COMPUTE_TARGET_ID = "019fa000-0000-7000-8000-000000000000";
const AGENT_SESSION_ID = "019fa111-1111-7111-8111-111111111111";
const USAGE_INSERT_BIND_PARAMETERS_PER_ROW = 13;

describe("component-usage writes stay inside the bind ceiling (ISS-8185)", () => {
  it("keeps every usage INSERT inside the limit and persists all rows at the wire cap", async () => {
    const { tx, executeRaw } = makeTx();

    await persistSessionComponentUsage(
      tx,
      COMPUTE_TARGET_ID,
      AGENT_SESSION_ID,
      sessionWithUsages(MAX_SYNCED_COMPONENT_USAGE)
    );

    const bindCounts = insertBindParameterCounts(executeRaw);
    expect(bindCounts.length).toBeGreaterThan(0);
    for (const count of bindCounts) {
      expect(count).toBeLessThanOrEqual(POSTGRES_MAX_BIND_PARAMETERS);
    }
    expect(insertedComponentKeys(executeRaw)).toEqual(
      expectedComponentKeys(MAX_SYNCED_COMPONENT_USAGE)
    );
  });

  it("binds a fixed three parameters for the FK lookup at the wire cap", async () => {
    const { findMany, queryRaw, tx } = makeTx();

    await persistSessionComponentUsage(
      tx,
      COMPUTE_TARGET_ID,
      AGENT_SESSION_ID,
      sessionWithUsages(MAX_SYNCED_COMPONENT_USAGE)
    );

    expect(findMany).not.toHaveBeenCalled();
    expect(rawBindCountsMatching(queryRaw, "FROM agent_components")).toEqual([
      3,
    ]);
  });

  it("binds a fixed six parameters for the branch-bucket prune at any payload size", async () => {
    const bindCounts: number[] = [];
    for (const usageCount of [1, MAX_SYNCED_COMPONENT_USAGE]) {
      const { tx, executeRaw } = makeTx();

      await persistSessionComponentUsage(
        tx,
        COMPUTE_TARGET_ID,
        AGENT_SESSION_ID,
        sessionWithUsages(usageCount)
      );

      const pruneBinds = rawBindCountsMatching(executeRaw, "DELETE FROM");
      expect(pruneBinds).toHaveLength(1);
      bindCounts.push(pruneBinds[0]);
    }

    expect(bindCounts).toEqual([6, 6]);
  });
});

function bindValueCount(values: readonly unknown[]): number {
  let total = 0;
  for (const value of values) {
    total += value instanceof Prisma.Sql ? bindValueCount(value.values) : 1;
  }
  return total;
}

function rawBindCountsMatching(
  executeRaw: ReturnType<typeof vi.fn>,
  sqlFragment: string
): number[] {
  const matched: number[] = [];
  for (const [strings, ...values] of executeRaw.mock.calls as [
    TemplateStringsArray,
    ...unknown[],
  ][]) {
    if (strings.join("").includes(sqlFragment)) {
      matched.push(bindValueCount(values));
    }
  }
  return matched;
}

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

function insertBindParameterCounts(executeRaw: ReturnType<typeof vi.fn>) {
  return insertValues(executeRaw).map((values) => values.length);
}

function insertValues(executeRaw: ReturnType<typeof vi.fn>): unknown[][] {
  const inserts: unknown[][] = [];
  for (const [strings, joined] of executeRaw.mock.calls as [
    TemplateStringsArray,
    Prisma.Sql,
  ][]) {
    if (strings.join("").includes("INSERT INTO")) {
      inserts.push(joined.values);
    }
  }
  return inserts;
}

function insertedComponentKeys(executeRaw: ReturnType<typeof vi.fn>): string[] {
  const keys: string[] = [];
  for (const values of insertValues(executeRaw)) {
    for (
      let index = 3;
      index < values.length;
      index += USAGE_INSERT_BIND_PARAMETERS_PER_ROW
    ) {
      keys.push(values[index] as string);
    }
  }
  return keys.sort();
}

function expectedComponentKeys(count: number): string[] {
  return Array.from({ length: count }, (_, index) =>
    componentKey(index)
  ).sort();
}

function componentKey(index: number): string {
  return `skill-${index}`;
}

function sessionWithUsages(count: number): SyncedAgentSession {
  const components: SyncedComponentUsage[] = Array.from(
    { length: count },
    (_, index) => ({
      componentKind: AgentComponentKind.Skill,
      componentKey: componentKey(index),
      externalComponentId: `skill::${index}`,
      harness: "claude",
      invocations: 1,
      errorCount: 0,
      gitBranch: `feat/${index}`,
      firstInvokedAt: "2026-05-01T10:00:00.000Z",
      lastInvokedAt: "2026-05-01T10:30:00.000Z",
    })
  );
  return { components } as unknown as SyncedAgentSession;
}
