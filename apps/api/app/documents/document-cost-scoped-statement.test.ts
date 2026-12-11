import { AttributionRelationshipKind } from "@repo/api/src/types/attribution-evidence";
import { DocumentType } from "@repo/api/src/types/document";
import { Prisma, withDb } from "@repo/database";
import { qualifiesForAllocationRecipient } from "@repo/lib/attribution/classify-operation";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { withScopedCostPredicate } from "./document-cost-population";
import { documentCostScopeService } from "./document-cost-scope-service";
import {
  aggregatesFromPredicate,
  documentCostService,
} from "./document-cost-service";

vi.mock("@repo/database", async (importActual) => {
  const actual = await importActual<typeof import("@repo/database")>();
  return {
    ...actual,
    Prisma: actual.Prisma,
    withDb: Object.assign(vi.fn(), {
      tx: async (run: () => unknown) => await run(),
    }),
  };
});

vi.mock("./document-cost-population", async (importActual) => ({
  ...(await importActual<typeof import("./document-cost-population")>()),
  withScopedCostPredicate: vi.fn(),
}));

const queryRaw = vi.fn(
  (_statement: Prisma.Sql): Promise<unknown[]> => Promise.resolve([])
);

const ORGANIZATION_ID = "68df578d-c667-7e21-8131-c2dd9071b493";
const USER_ID = "019ef509-5774-7618-922c-753000d5f079";
const NOW = new Date("2026-10-02T12:00:00.000Z");
const PREDICATE = Prisma.sql`SELECT a.id FROM artifacts a WHERE a.name = ${"needle"}`;

beforeEach(() => {
  queryRaw.mockClear();
  vi.mocked(withDb).mockImplementation((run) =>
    Promise.resolve(run({ $queryRaw: queryRaw } as never))
  );
  vi.mocked(withScopedCostPredicate).mockImplementation(
    async (_org, _user, _scope, _now, read) => ({
      ok: true,
      value: await read(PREDICATE),
    })
  );
});

describe("the aggregating cost read's statement count", () => {
  it.each([
    ["one row", Prisma.sql`SELECT a.id FROM artifacts a WHERE a.id = 'x'`],
    [
      "every row the filter admits",
      Prisma.sql`SELECT a.id FROM artifacts a WHERE a.organization_id = 'y'`,
    ],
  ])("issues two statements for a predicate selecting %s", async (_, sql) => {
    await documentCostService.readAggregate(
      ORGANIZATION_ID,
      { artifactIds: [], scope: { types: [DocumentType.Feature] } },
      sql,
      NOW
    );

    expect(queryRaw).toHaveBeenCalledTimes(2);
  });

  it("sends the predicate itself, and binds no list of document ids", async () => {
    await documentCostService.readAggregate(
      ORGANIZATION_ID,
      { artifactIds: [], scope: { types: [DocumentType.Feature] } },
      PREDICATE,
      NOW
    );

    const statements = queryRaw.mock.calls.map(([statement]) => statement);
    expect(statements).toHaveLength(2);
    for (const statement of statements) {
      expect(statement.sql).toContain("population AS (");
      expect(statement.values).toContain("needle");
      const arrays = statement.values.filter((value) => Array.isArray(value));
      expect(arrays.every((value) => (value as unknown[]).length <= 4)).toBe(
        true
      );
    }
  });
});

describe("which rows decide whose shares count", () => {
  it("admits the kinds the allocation kernel writes shares under", async () => {
    await documentCostService.readAggregate(
      ORGANIZATION_ID,
      { artifactIds: [], scope: { types: [DocumentType.Feature] } },
      PREDICATE,
      NOW
    );

    const statements = queryRaw.mock.calls.map(([statement]) => statement);
    expect(statements).toHaveLength(2);
    for (const statement of statements) {
      expect(statement.sql).toContain("agent_session_operation_evidence");
      expect(statement.sql).toContain("e.relationship_kind = ANY(");
      expect(statement.values).toContainEqual([
        ...ALLOCATION_RECIPIENT_RELATIONSHIP_KINDS,
      ]);
      expect(
        ALLOCATION_RECIPIENT_RELATIONSHIP_KINDS.includes(
          AttributionRelationshipKind.Implementation
        )
      ).toBe(true);
    }
  });

  it("binds no allocation version restriction on the shares it sums", async () => {
    await documentCostService.readAggregate(
      ORGANIZATION_ID,
      { artifactIds: [], scope: { types: [DocumentType.Feature] } },
      PREDICATE,
      NOW
    );

    for (const [statement] of queryRaw.mock.calls) {
      expect(statement.sql).not.toContain("contract_version");
      expect(statement.sql).not.toContain("policy_version");
    }
  });
});

describe("the window's lower bound", () => {
  it("floors a mid-day startDate to its UTC day before comparing bucket_start", async () => {
    await documentCostService.readAggregate(
      ORGANIZATION_ID,
      {
        artifactIds: [],
        scope: { types: [DocumentType.Prd] },
        startDate: "2026-10-01T15:00:00.000Z",
      },
      PREDICATE,
      NOW
    );

    const bounded = queryRaw.mock.calls
      .map(([statement]) => statement)
      .filter((statement) =>
        statement.values.includes("2026-10-01T15:00:00.000Z")
      );
    expect(bounded.length).toBeGreaterThan(0);
    for (const statement of bounded) {
      expect(statement.sql).toContain(
        "s.bucket_start >= date_trunc('day', ?::timestamp)"
      );
    }
  });
});

describe("which scoped requests the statement answers", () => {
  it("routes an unnamed Issues scope from the service to the statements", async () => {
    await documentCostScopeService.read(ORGANIZATION_ID, USER_ID, {
      artifactIds: [],
      scope: { types: [DocumentType.Feature] },
    });

    expect(withScopedCostPredicate).toHaveBeenCalledTimes(1);
    expect(queryRaw).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["an Issues listing", { types: [DocumentType.Feature] }],
    ["a Documents listing", { types: [DocumentType.Prd] }],
    [
      "a listing mixing Issues and Documents",
      { types: [DocumentType.Feature, DocumentType.Prd] },
    ],
    ["an untyped scope, which defaults to the document subtypes", {}],
  ])("takes %s with no named selection", (_reason, scope) => {
    expect(aggregatesFromPredicate(scope)).toBe(true);
  });

  it.each([
    [
      "a named selection is owed per-document rows",
      { types: [DocumentType.Feature], artifactIds: ["a"] },
    ],
    ["an empty named selection is still a selection", { artifactIds: [] }],
    ["an unscoped request has no predicate", undefined],
  ])("leaves the per-document read %s", (_reason, scope) => {
    expect(aggregatesFromPredicate(scope)).toBe(false);
  });
});

const ALLOCATION_RECIPIENT_RELATIONSHIP_KINDS = Object.values(
  AttributionRelationshipKind
).filter(qualifiesForAllocationRecipient);
