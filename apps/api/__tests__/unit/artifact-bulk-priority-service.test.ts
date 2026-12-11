import { randomUUID } from "node:crypto";
import { ArtifactPriorityMutationErrorCode } from "@repo/api/src/types/artifact-priority-mutation";
import { Priority } from "@repo/api/src/types/common";
import { beforeEach, describe, expect, it, vi } from "vitest";

const DB = vi.hoisted(() => {
  type Row = {
    id: string;
    organizationId: string;
    type: string;
    priority: string | null;
  };
  type Bind = { joined: { values: string[] }[] } | string;
  type Where = {
    type?: string;
    organizationId?: string;
    id?: string | { in?: string[] };
    priority?: string | null;
  };

  const state = {
    rows: [] as Row[],
    lockedReadCalls: 0,
    lastLockSql: "",
  };

  function matches(row: Row, where: Where): boolean {
    if (where.type !== undefined && row.type !== where.type) {
      return false;
    }
    if (
      where.organizationId !== undefined &&
      row.organizationId !== where.organizationId
    ) {
      return false;
    }
    if (typeof where.id === "string" && row.id !== where.id) {
      return false;
    }
    if (
      where.id &&
      typeof where.id === "object" &&
      where.id.in &&
      !where.id.in.includes(row.id)
    ) {
      return false;
    }
    if (
      Object.hasOwn(where, "priority") &&
      row.priority !== (where.priority ?? null)
    ) {
      return false;
    }
    return true;
  }

  function lockedRead(query: { sql: string; values: Bind[] }) {
    state.lockedReadCalls += 1;
    state.lastLockSql = query.sql;
    const [idList, organizationId, type] = query.values;
    const ids =
      typeof idList === "string"
        ? []
        : idList.joined.map((node) => node.values[0]);
    return Promise.resolve(
      state.rows
        .filter(
          (row) =>
            ids.includes(row.id) &&
            row.organizationId === organizationId &&
            row.type === type
        )
        .sort((left, right) => left.id.localeCompare(right.id))
        .map((row) => ({ id: row.id, priority: row.priority }))
    );
  }

  const artifact = {
    updateMany({ where, data }: { where: Where; data: { priority: string } }) {
      const hits = state.rows.filter((row) => matches(row, where));
      for (const row of hits) {
        row.priority = data.priority;
      }
      return Promise.resolve({ count: hits.length });
    },
  };

  const client = { artifact, $queryRaw: lockedRead };

  return {
    state,
    withDb: Object.assign(
      vi.fn((fn: (db: typeof client) => unknown) => fn(client)),
      { tx: vi.fn((fn: (tx: typeof client) => unknown) => fn(client)) }
    ),
  };
});

vi.mock("@repo/database", () => ({
  ArtifactType: { DOCUMENT: "DOCUMENT" },
  Prisma: {
    join: (items: { values: string[] }[]) => ({ joined: items }),
    sql: (strings: TemplateStringsArray, ...values: unknown[]) => ({
      sql: strings.join("?"),
      values,
    }),
  },
  withDb: DB.withDb,
}));

import { artifactBulkPriorityService } from "@/app/documents/artifact-bulk-priority-service";

const ORG = "org-1";
const OTHER_ORG = "org-2";
const ID_A = randomUUID();
const ID_B = randomUUID();
const ID_OTHER_ORG = randomUUID();

function priorityOf(id: string): string | null | undefined {
  return DB.state.rows.find((row) => row.id === id)?.priority;
}

describe("artifactBulkPriorityService.batchUpdatePriority", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    DB.state.lockedReadCalls = 0;
    DB.state.lastLockSql = "";
    DB.state.rows = [
      {
        id: ID_A,
        organizationId: ORG,
        type: "DOCUMENT",
        priority: Priority.Low,
      },
      {
        id: ID_B,
        organizationId: ORG,
        type: "DOCUMENT",
        priority: Priority.Urgent,
      },
      {
        id: ID_OTHER_ORG,
        organizationId: OTHER_ORG,
        type: "DOCUMENT",
        priority: Priority.Low,
      },
    ];
  });

  it("fails without writing when an id is not in the organization", async () => {
    const result = await artifactBulkPriorityService.batchUpdatePriority(
      [ID_A, randomUUID()],
      Priority.Urgent,
      ORG
    );

    expect(result.ok).toBe(false);
    expect(priorityOf(ID_A)).toBe(Priority.Low);
  });

  it("treats an artifact in another organization as missing, and leaves it alone", async () => {
    const result = await artifactBulkPriorityService.batchUpdatePriority(
      [ID_A, ID_OTHER_ORG],
      Priority.Urgent,
      ORG
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.status).toBe(400);
      expect(result.error.message).toContain(ID_OTHER_ORG);
    }
    expect(priorityOf(ID_OTHER_ORG)).toBe(Priority.Low);
    expect(priorityOf(ID_A)).toBe(Priority.Low);
  });

  it("writes only the rows whose priority actually moves", async () => {
    const result = await artifactBulkPriorityService.batchUpdatePriority(
      [ID_A, ID_B],
      Priority.Urgent,
      ORG
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.changedIds).toEqual([ID_A]);
      expect(result.value.updatedIds).toEqual([ID_A, ID_B]);
    }
    expect(priorityOf(ID_A)).toBe(Priority.Urgent);
  });

  it("issues no write when every row is already at the target", async () => {
    const result = await artifactBulkPriorityService.batchUpdatePriority(
      [ID_B],
      Priority.Urgent,
      ORG
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.changedIds).toEqual([]);
      expect(result.value.beforePriorities.size).toBe(0);
    }
  });

  it("reports an unset prior priority as a present key holding null", async () => {
    DB.state.rows = [
      { id: ID_A, organizationId: ORG, type: "DOCUMENT", priority: null },
    ];

    const result = await artifactBulkPriorityService.batchUpdatePriority(
      [ID_A],
      Priority.Urgent,
      ORG
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.beforePriorities.has(ID_A)).toBe(true);
      expect(result.value.beforePriorities.get(ID_A)).toBeNull();
    }
  });

  it("reports each changed row's prior priority", async () => {
    DB.state.rows = [
      { id: ID_A, organizationId: ORG, type: "DOCUMENT", priority: null },
      {
        id: ID_B,
        organizationId: ORG,
        type: "DOCUMENT",
        priority: Priority.Low,
      },
    ];

    const result = await artifactBulkPriorityService.batchUpdatePriority(
      [ID_A, ID_B],
      Priority.High,
      ORG
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect([...result.value.beforePriorities]).toEqual([
        [ID_A, null],
        [ID_B, Priority.Low],
      ]);
    }
  });

  it("reads the rows once, so no second snapshot can skew the prior values", async () => {
    await artifactBulkPriorityService.batchUpdatePriority(
      [ID_A, ID_B],
      Priority.Urgent,
      ORG
    );

    expect(DB.state.lockedReadCalls).toBe(1);
  });

  it("takes a row lock in id order before deciding anything", async () => {
    await artifactBulkPriorityService.batchUpdatePriority(
      [ID_A, ID_B],
      Priority.High,
      ORG
    );

    expect(DB.state.lastLockSql).toContain("FOR NO KEY UPDATE");
    expect(DB.state.lastLockSql).toContain('ORDER BY "id" ASC');
  });

  it("rejects the whole batch when one guarded row already holds a different priority", async () => {
    const result = await artifactBulkPriorityService.batchUpdatePriority(
      [ID_A, ID_B],
      Priority.High,
      ORG,
      { [ID_A]: Priority.Low, [ID_B]: Priority.Medium }
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.status).toBe(409);
      expect(result.error.code).toBe(
        ArtifactPriorityMutationErrorCode.StalePriority
      );
      expect(result.error.details?.stalePriorities).toEqual([
        {
          documentId: ID_B,
          currentPriority: Priority.Urgent,
          expectedPriority: Priority.Medium,
        },
      ]);
    }
    expect(priorityOf(ID_A)).toBe(Priority.Low);
    expect(priorityOf(ID_B)).toBe(Priority.Urgent);
  });

  it("treats a null expectation as a guard on the unset state", async () => {
    DB.state.rows = [
      { id: ID_A, organizationId: ORG, type: "DOCUMENT", priority: null },
      {
        id: ID_B,
        organizationId: ORG,
        type: "DOCUMENT",
        priority: Priority.Low,
      },
    ];

    const honored = await artifactBulkPriorityService.batchUpdatePriority(
      [ID_A],
      Priority.High,
      ORG,
      { [ID_A]: null }
    );
    expect(honored.ok).toBe(true);
    expect(priorityOf(ID_A)).toBe(Priority.High);

    const refused = await artifactBulkPriorityService.batchUpdatePriority(
      [ID_B],
      Priority.High,
      ORG,
      { [ID_B]: null }
    );
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      expect(refused.error.details?.stalePriorities).toEqual([
        {
          documentId: ID_B,
          currentPriority: Priority.Low,
          expectedPriority: null,
        },
      ]);
    }
    expect(priorityOf(ID_B)).toBe(Priority.Low);
  });

  it("writes unguarded when the caller sends no expectation map", async () => {
    const result = await artifactBulkPriorityService.batchUpdatePriority(
      [ID_A],
      Priority.Urgent,
      ORG
    );

    expect(result.ok).toBe(true);
    expect(priorityOf(ID_A)).toBe(Priority.Urgent);
  });

  it("never refuses a row that already holds the target, and still refuses a stale one", async () => {
    const retried = await artifactBulkPriorityService.batchUpdatePriority(
      [ID_B],
      Priority.Urgent,
      ORG,
      { [ID_B]: Priority.Medium }
    );
    expect(retried.ok).toBe(true);
    if (retried.ok) {
      expect(retried.value.changedIds).toEqual([]);
    }

    const refused = await artifactBulkPriorityService.batchUpdatePriority(
      [ID_A, ID_B],
      Priority.Urgent,
      ORG,
      { [ID_A]: Priority.High, [ID_B]: Priority.Medium }
    );
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      expect(refused.error.details?.stalePriorities).toEqual([
        {
          documentId: ID_A,
          currentPriority: Priority.Low,
          expectedPriority: Priority.High,
        },
      ]);
    }
    expect(priorityOf(ID_A)).toBe(Priority.Low);
  });

  it("guards only the ids the map mentions, and writes the rest", async () => {
    const result = await artifactBulkPriorityService.batchUpdatePriority(
      [ID_A, ID_B],
      Priority.High,
      ORG,
      { [ID_A]: Priority.Low }
    );

    expect(result.ok).toBe(true);
    expect(priorityOf(ID_A)).toBe(Priority.High);
    expect(priorityOf(ID_B)).toBe(Priority.High);
  });
});
