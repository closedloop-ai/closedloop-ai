import { MovePosition } from "@repo/api/src/types/project-artifact-move";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", async () => {
  const actual =
    await vi.importActual<typeof import("@repo/database")>("@repo/database");
  return { ...actual, withDb: createFakeWithDb() };
});

import { ArtifactType } from "@repo/database";
import { documentMoveService } from "../document-move-service";

const ORG = "org-move-service";
const OTHER_ORG = "org-intruder";
const PROJECT = "project-move-service";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";

const TIED_AT = new Date("2026-01-01T00:00:00.000Z");

type StoredArtifact = {
  id: string;
  organizationId: string;
  projectId: string;
  type: string;
  sortOrder: number | null;
  createdAt: Date;
};

type OrderByClause = Record<string, "asc" | "desc">;

const store: { artifacts: StoredArtifact[] } = { artifacts: [] };

const statementLog: string[] = [];

const rawQueries: { sql: string; values: unknown[] }[] = [];

function compareRows(
  orderBy: OrderByClause[],
  a: StoredArtifact,
  b: StoredArtifact
): number {
  for (const clause of orderBy) {
    const [field, direction] = Object.entries(clause)[0] as [
      keyof StoredArtifact,
      "asc" | "desc",
    ];
    const left = a[field];
    const right = b[field];
    if (left === null || right === null) {
      if (left === right) {
        continue;
      }
      return left === null ? 1 : -1;
    }
    let comparison = 0;
    if (left instanceof Date && right instanceof Date) {
      comparison = left.getTime() - right.getTime();
    } else if (typeof left === "number" && typeof right === "number") {
      comparison = left - right;
    } else {
      comparison = String(left).localeCompare(String(right));
    }
    if (comparison !== 0) {
      return direction === "desc" ? -comparison : comparison;
    }
  }
  return 0;
}

function makeClient() {
  return {
    artifact: {
      findMany: ({
        where,
        orderBy,
      }: {
        where: {
          organizationId: string;
          projectId: string;
          type: string;
        };
        orderBy: OrderByClause[];
      }) => {
        statementLog.push("artifact.findMany");
        const matched = store.artifacts.filter(
          (row) =>
            row.organizationId === where.organizationId &&
            row.projectId === where.projectId &&
            row.type === where.type
        );
        return Promise.resolve(
          [...matched]
            .sort((left, right) => compareRows(orderBy, left, right))
            .map((row) => ({ id: row.id }))
        );
      },
    },
    $executeRaw: (query: { sql: string; values: unknown[] }) => {
      statementLog.push("$executeRaw");
      rawQueries.push({ sql: query.sql, values: query.values });
      return Promise.resolve(1);
    },
  };
}

function createFakeWithDb() {
  const withDbFn = (fn: (db: unknown) => unknown) => fn(makeClient());
  const tx = (fn: (client: unknown) => unknown) => fn(makeClient());
  return Object.assign(withDbFn, { tx });
}

function seed(
  id: string,
  overrides: Partial<StoredArtifact> = {}
): StoredArtifact {
  const row: StoredArtifact = {
    createdAt: TIED_AT,
    id,
    organizationId: ORG,
    projectId: PROJECT,
    sortOrder: 1000,
    type: ArtifactType.DOCUMENT,
    ...overrides,
  };
  store.artifacts.push(row);
  return row;
}

beforeEach(() => {
  store.artifacts.length = 0;
  statementLog.length = 0;
  rawQueries.length = 0;
  vi.restoreAllMocks();
  vi.spyOn(documentMoveService, "reorder").mockResolvedValue([]);
});

describe("moveArtifact — the project rank lock", () => {
  it("takes the lock as the transaction's first statement, before the ordering read", async () => {
    seed(A, { sortOrder: 0 });
    seed(B, { sortOrder: 1000 });

    const result = await documentMoveService.moveArtifact(PROJECT, ORG, {
      artifactId: B,
      position: MovePosition.Top,
    });

    expect(result.ok).toBe(true);
    expect(statementLog.slice(0, 2)).toEqual([
      "$executeRaw",
      "artifact.findMany",
    ]);
    expect(rawQueries).toHaveLength(1);
    expect(rawQueries[0]?.sql).toContain("pg_advisory_xact_lock");
    expect(rawQueries[0]?.values).toContain(PROJECT);
  });
});

describe("moveArtifact — the observed ordering", () => {
  it("breaks a sortOrder-and-createdAt tie on the id, ascending", async () => {
    seed(C);
    seed(B);
    seed(A);

    const result = await documentMoveService.moveArtifact(PROJECT, ORG, {
      artifactId: C,
      expectedOrder: [A, B, C],
      position: MovePosition.Top,
    });

    expect(result.ok).toBe(true);
  });

  it("refuses a precondition that disagrees with that total order", async () => {
    seed(C);
    seed(B);
    seed(A);

    const result = await documentMoveService.moveArtifact(PROJECT, ORG, {
      artifactId: C,
      expectedOrder: [C, B, A],
      position: MovePosition.Top,
    });

    expect(result.ok).toBe(false);
  });

  it("never admits another organization's row into the ordering", async () => {
    seed(A);
    seed(B);
    seed("44444444-4444-4444-8444-444444444444", {
      organizationId: OTHER_ORG,
    });

    const result = await documentMoveService.moveArtifact(PROJECT, ORG, {
      artifactId: B,
      expectedOrder: [A, B],
      position: MovePosition.Top,
    });

    expect(result.ok).toBe(true);
    expect(documentMoveService.reorder).toHaveBeenCalledWith(
      PROJECT,
      [B, A],
      ORG
    );
  });
});
