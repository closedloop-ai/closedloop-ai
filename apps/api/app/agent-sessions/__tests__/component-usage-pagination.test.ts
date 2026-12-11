import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import type { SyncedComponentUsage } from "@repo/api/src/types/agent-session";
import { describe, expect, it, vi } from "vitest";
import {
  decodeBranchBucketPrune,
  isBranchBucketPrune,
} from "../../../__tests__/support/agent-sessions/component-usage-sync.test-harness";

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
  Prisma: { join: sqlJoin, sql: sqlTag },
}));

import { persistSessionComponentUsage } from "../service/component-usage";

const COMPUTE_TARGET_ID = "target-pagination-1";
const SESSION_ARTIFACT_ID = "session-artifact-pagination-1";
const VALUES_PER_ROW = 13;

type PruneClause = {
  componentKind: string;
  componentKey: string;
  gitBranch: { notIn: string[] };
};

type WrittenRow = {
  componentKind: string;
  componentKey: string;
  gitBranch: string;
};

function buildUsage(
  componentKey: string,
  gitBranch: string | null = null
): SyncedComponentUsage {
  return {
    componentKind: AgentComponentKind.Tool,
    componentKey,
    externalComponentId: null,
    harness: "claude",
    invocations: 3,
    errorCount: 0,
    firstInvokedAt: "2026-06-10T10:00:00.000Z",
    lastInvokedAt: "2026-06-10T10:30:00.000Z",
    gitBranch,
    componentVersionHash: null,
  };
}

function buildTx() {
  const pruneClauses: PruneClause[] = [];
  const writtenRows: WrittenRow[] = [];
  const deleteMany = vi.fn((input: { where?: { OR?: PruneClause[] } }) => {
    pruneClauses.push(...(input.where?.OR ?? []));
    return Promise.resolve({ count: 0 });
  });
  const executeRaw = vi.fn(
    (
      strings: TemplateStringsArray | readonly string[],
      ...expressions: unknown[]
    ) => {
      if (isBranchBucketPrune(strings)) {
        deleteMany(decodeBranchBucketPrune(expressions));
        return Promise.resolve(0);
      }
      const values = expressions.flatMap((expression) =>
        expression &&
        Array.isArray((expression as { values?: unknown[] }).values)
          ? (expression as { values: unknown[] }).values
          : [expression]
      );
      for (let index = 0; index < values.length; index += VALUES_PER_ROW) {
        const [, , componentKind, componentKey, gitBranch] = values.slice(
          index,
          index + VALUES_PER_ROW
        );
        if (componentKind === undefined) {
          continue;
        }
        writtenRows.push({
          componentKind: componentKind as string,
          componentKey: componentKey as string,
          gitBranch: gitBranch as string,
        });
      }
      return Promise.resolve(0);
    }
  );
  const tx = {
    $executeRaw: executeRaw,
    agentComponent: { findMany: vi.fn().mockResolvedValue([]) },
    agentComponentSessionUsage: { deleteMany },
  };
  return { deleteMany, pruneClauses, tx, writtenRows };
}

async function applyPart(
  tx: ReturnType<typeof buildTx>["tx"],
  components: SyncedComponentUsage[]
): Promise<void> {
  await persistSessionComponentUsage(
    tx as never,
    COMPUTE_TARGET_ID,
    SESSION_ARTIFACT_ID,
    { components } as never
  );
}

describe("ISS-6884: component-usage pagination is lossless cloud-side", () => {
  it("prunes only the groups a part actually carries, never a group it omits", async () => {
    const partOne = [buildUsage("tool-a"), buildUsage("tool-b")];
    const partTwo = [buildUsage("tool-c"), buildUsage("tool-d")];
    const harness = buildTx();

    await applyPart(harness.tx, partOne);
    await applyPart(harness.tx, partTwo);

    expect(harness.deleteMany).toHaveBeenCalledTimes(2);
    const prunedKeys = harness.pruneClauses.map(
      (clause) => clause.componentKey
    );
    expect(prunedKeys.sort()).toEqual(["tool-a", "tool-b", "tool-c", "tool-d"]);
    for (const clause of harness.pruneClauses) {
      expect(clause.gitBranch.notIn).toEqual([""]);
    }
  });

  it("writes the union of two disjoint parts, each row exactly once", async () => {
    const partOne = [buildUsage("tool-a"), buildUsage("tool-b", "feat/one")];
    const partTwo = [buildUsage("tool-c"), buildUsage("tool-b2", "feat/two")];
    const harness = buildTx();

    await applyPart(harness.tx, partOne);
    await applyPart(harness.tx, partTwo);

    const written = harness.writtenRows.map(
      (row) => `${row.componentKey}|${row.gitBranch}`
    );
    expect(written.sort()).toEqual([
      "tool-a|",
      "tool-b2|feat/two",
      "tool-b|feat/one",
      "tool-c|",
    ]);
    expect(new Set(written).size).toBe(written.length);
  });

  it("keeps every branch bucket of a group carried whole in one part", async () => {
    const wholeGroup = [
      buildUsage("tool-multi", "feat/one"),
      buildUsage("tool-multi", "feat/two"),
      buildUsage("tool-multi", "feat/three"),
    ];
    const harness = buildTx();

    await applyPart(harness.tx, wholeGroup);

    expect(harness.pruneClauses).toHaveLength(1);
    expect(harness.pruneClauses[0]?.gitBranch.notIn.sort()).toEqual([
      "feat/one",
      "feat/three",
      "feat/two",
    ]);
    expect(harness.writtenRows).toHaveLength(3);
  });
});
