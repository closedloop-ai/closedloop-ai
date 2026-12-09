import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  CustomFieldEntityType,
  CustomFieldType,
} from "@repo/api/src/types/custom-field";
import {
  CUSTOM_FIELD_FILTER_MAX_MATCHED_ENTITIES,
  CustomFieldFilterOperator,
} from "@repo/api/src/types/custom-field-list-query";
import { DocumentStatus, DocumentType } from "@repo/api/src/types/document";
import type { User } from "@repo/api/src/types/user";
import { Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  createTestOrganization,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { resolveBatchSelection } from "./batch-selection-resolver";
import { documentCostScopeService } from "./document-cost-scope-service";
import { documentSummaryService } from "./document-summary-service";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const FACET_SIZE = CUSTOM_FIELD_FILTER_MAX_MATCHED_ENTITIES;

let mockUser: User;

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth:
    (handler: (context: unknown, request: Request) => unknown) =>
    (request: Request) =>
      handler(
        { user: mockUser, authMethod: "session", clerkUserId: "clerk_test" },
        request
      ),
}));

type BoundsFixture = {
  organizationId: string;
  user: User;
  facetAFieldId: string;
  facetBFieldId: string;
  popularFieldId: string;
  sortFieldId: string;
  smallKeepFieldId: string;
  narrowArtifactIds: string[];
};

const POPULAR_VALUE = "popular";
const SMALL_KEEP_VALUE = "keep";
const NARROW_COUNT = 5;

async function seedBoundsFixture(): Promise<BoundsFixture> {
  const organizationId = await createTestOrganization();
  const user = await createTestUser(organizationId);

  const makeField = async (name: string, fieldType: CustomFieldType) =>
    await withDb((db) =>
      db.customField.create({
        data: {
          organizationId,
          name,
          fieldType,
          entityTypes: [CustomFieldEntityType.Document],
          showInTable: true,
          isSortable: true,
          isSearchable: true,
        },
        select: { id: true },
      })
    );

  const facetA = await makeField("Facet A", CustomFieldType.Text);
  const facetB = await makeField("Facet B", CustomFieldType.Text);
  const popular = await makeField("Popular", CustomFieldType.Text);
  const sortField = await makeField("Sort Me", CustomFieldType.Text);
  const smallKeep = await makeField("Small Keep", CustomFieldType.Text);

  await withDb((db) =>
    db.$executeRaw(Prisma.sql`
      INSERT INTO artifacts (id, organization_id, type, subtype, name, status, created_at, updated_at)
      SELECT
        gen_random_uuid(),
        ${organizationId}::uuid,
        ${ArtifactType.Document}::"ArtifactType",
        ${DocumentType.Feature}::"ArtifactSubtype",
        'bulk-' || g,
        ${DocumentStatus.Draft},
        now(),
        now()
      FROM generate_series(1, ${FACET_SIZE * 2}) g
    `)
  );

  const narrowArtifactIds: string[] = [];
  for (let i = 0; i < NARROW_COUNT; i++) {
    const artifact = await withDb((db) =>
      db.artifact.create({
        data: {
          organizationId,
          type: ArtifactType.Document,
          subtype: DocumentType.Prd,
          name: `narrow-${i}`,
          status: DocumentStatus.Draft,
          createdById: user.id,
        },
        select: { id: true },
      })
    );
    narrowArtifactIds.push(artifact.id);
  }

  const bulkIds = await withDb((db) =>
    db.artifact.findMany({
      where: { organizationId, subtype: DocumentType.Feature },
      select: { id: true },
      orderBy: { name: "asc" },
    })
  );

  await insertTextValues(
    facetA.id,
    organizationId,
    bulkIds.slice(0, FACET_SIZE).map((row) => row.id),
    "a"
  );
  await insertTextValues(
    facetB.id,
    organizationId,
    bulkIds.slice(FACET_SIZE).map((row) => row.id),
    "b"
  );

  await insertTextValues(
    popular.id,
    organizationId,
    bulkIds
      .slice(0, CUSTOM_FIELD_FILTER_MAX_MATCHED_ENTITIES + 1)
      .map((row) => row.id),
    POPULAR_VALUE
  );
  await insertTextValues(
    popular.id,
    organizationId,
    narrowArtifactIds,
    POPULAR_VALUE
  );

  await insertTextValues(
    smallKeep.id,
    organizationId,
    narrowArtifactIds,
    SMALL_KEEP_VALUE
  );

  await withDb((db) =>
    db.$executeRaw(Prisma.sql`ANALYZE artifacts, custom_field_values`)
  );

  return {
    organizationId,
    user,
    facetAFieldId: facetA.id,
    facetBFieldId: facetB.id,
    popularFieldId: popular.id,
    sortFieldId: sortField.id,
    smallKeepFieldId: smallKeep.id,
    narrowArtifactIds,
  };
}

async function insertTextValues(
  customFieldId: string,
  organizationId: string,
  entityIds: string[],
  value: string
): Promise<void> {
  if (entityIds.length === 0) {
    return;
  }
  await withDb((db) =>
    db.$executeRaw(Prisma.sql`
      INSERT INTO custom_field_values (
        id, custom_field_id, organization_id, entity_type, entity_id,
        text_value, display_value, multi_enum_value_ids, people_value_ids, updated_at
      )
      SELECT
        gen_random_uuid(),
        ${customFieldId}::uuid,
        ${organizationId}::uuid,
        ${CustomFieldEntityType.Document}::"CustomFieldEntityType",
        entity_id,
        ${value},
        ${value},
        '{}',
        '{}',
        now()
      FROM unnest(${entityIds}::uuid[]) AS entity_id
      ON CONFLICT (custom_field_id, entity_type, entity_id) DO NOTHING
    `)
  );
}

async function dropBoundsFixture(organizationId: string): Promise<void> {
  await withDb(async (db) => {
    await db.customFieldValue.deleteMany({ where: { organizationId } });
    await db.customField.deleteMany({ where: { organizationId } });
    await db.artifact.deleteMany({ where: { organizationId } });
    await db.user.deleteMany({ where: { organizationId } });
    await db.organization.delete({ where: { id: organizationId } });
  });
}

async function callDocumentsRoute(
  query: Record<string, string>
): Promise<{ status: number; body: Record<string, unknown> }> {
  const { GET } = await import("./route");
  const { NextRequest } = await import("next/server");
  const url = new URL("http://localhost:3002/documents");
  for (const [key, value] of Object.entries(query)) {
    url.searchParams.set(key, value);
  }
  const response = (await GET(
    new NextRequest(url, { method: "GET" }) as never,
    undefined as never
  )) as Response;
  return { status: response.status, body: await response.json() };
}

function encodeFilters(
  filters: { fieldId: string; operator: string; values?: string[] }[]
): string {
  return JSON.stringify(filters);
}

describeIfDb("custom-field list query bounds (ISS-7211 review)", () => {
  let fixture: BoundsFixture;

  beforeAll(async () => {
    fixture = await seedBoundsFixture();
    mockUser = fixture.user;
  });

  afterAll(async () => {
    if (fixture) {
      await dropBoundsFixture(fixture.organizationId);
    }
  });

  describe("the aggregate id constraint (whitlockk, tamsinb)", () => {
    it("answers two disjoint isEmpty facets end to end once the request narrows", async () => {
      const { status, body } = await callDocumentsRoute({
        type: DocumentType.Prd,
        limit: "50",
        includeTotal: "true",
        customFieldFilters: encodeFilters([
          {
            fieldId: fixture.facetAFieldId,
            operator: CustomFieldFilterOperator.IsEmpty,
          },
          {
            fieldId: fixture.facetBFieldId,
            operator: CustomFieldFilterOperator.IsEmpty,
          },
        ]),
      });

      expect(status).toBe(200);
      const page = body.data as { items: { id: string }[]; total: number };
      expect(page.total).toBe(NARROW_COUNT);
    });
  });

  describe("the cap is measured on the scoped population (whitlockk)", () => {
    it("answers a five-row narrowed query against a value used past the org-wide cap", async () => {
      const { status, body } = await callDocumentsRoute({
        type: DocumentType.Prd,
        limit: "50",
        includeTotal: "true",
        customFieldFilters: encodeFilters([
          {
            fieldId: fixture.popularFieldId,
            operator: CustomFieldFilterOperator.IsAnyOf,
            values: [POPULAR_VALUE],
          },
        ]),
      });

      expect(status).toBe(200);
      const page = body.data as { items: { id: string }[]; total: number };
      expect(page.total).toBe(NARROW_COUNT);
      expect(page.items).toHaveLength(NARROW_COUNT);
    });

    it("serves the same facet un-narrowed, which the list read no longer bounds (ISS-13034)", async () => {
      const { status, body } = await callDocumentsRoute({
        limit: "50",
        includeTotal: "true",
        customFieldFilters: encodeFilters([
          {
            fieldId: fixture.popularFieldId,
            operator: CustomFieldFilterOperator.IsAnyOf,
            values: [POPULAR_VALUE],
          },
        ]),
      });

      expect(status).toBe(200);
      const page = body.data as { items: { id: string }[]; total: number };
      const popular = await withDb((db) =>
        db.customFieldValue.count({
          where: {
            organizationId: fixture.organizationId,
            customFieldId: fixture.popularFieldId,
            textValue: POPULAR_VALUE,
          },
        })
      );
      expect(popular).toBeGreaterThan(CUSTOM_FIELD_FILTER_MAX_MATCHED_ENTITIES);
      expect(page.total).toBe(popular);
      expect(page.items).toHaveLength(50);
    });

    it("answers that facet with one population on the list, the summary band, select-all and the cost scope (ISS-13034)", async () => {
      const facet = [
        {
          fieldId: fixture.popularFieldId,
          operator: CustomFieldFilterOperator.IsAnyOf,
          values: [POPULAR_VALUE],
        },
      ];
      const { status, body } = await callDocumentsRoute({
        limit: "1",
        includeTotal: "true",
        customFieldFilters: encodeFilters(facet),
      });
      const summary = await documentSummaryService.summarizeScope(
        { organizationId: fixture.organizationId, customFieldFilters: facet },
        fixture.user.id
      );
      const selection = await resolveBatchSelection(
        { selection: { query: { customFieldFilters: facet } } },
        {
          organizationId: fixture.organizationId,
          viewerUserId: fixture.user.id,
        }
      );

      const costs = await documentCostScopeService.read(
        fixture.organizationId,
        fixture.user.id,
        {
          artifactIds: [],
          scope: {
            types: [DocumentType.Feature, DocumentType.Prd],
            customFieldFilters: facet,
          },
        }
      );

      expect(status).toBe(200);
      const listTotal = (body.data as { total: number }).total;
      expect(listTotal).toBeGreaterThan(
        CUSTOM_FIELD_FILTER_MAX_MATCHED_ENTITIES
      );
      expect({
        summary: summary.ok ? summary.value.total : summary.error,
        selection: selection.ok ? selection.value : selection.error.details,
        costs: costs.ok ? costs.value.coverage?.documentCount : costs.error,
      }).toEqual({
        summary: listTotal,
        selection: { limit: 500, resolvedTotal: listTotal },
        costs: listTotal,
      });
    });
  });

  describe("a bounded page stays a bounded read (whitlockk)", () => {
    it("serves a custom-field sort over the un-narrowed population (ISS-13034)", async () => {
      const { status, body } = await callDocumentsRoute({
        limit: "1",
        includeTotal: "true",
        customFieldSortId: fixture.sortFieldId,
      });

      expect(status).toBe(200);
      const page = body.data as { items: { id: string }[]; total: number };
      const population = await withDb((db) =>
        db.artifact.count({
          where: {
            organizationId: fixture.organizationId,
            type: ArtifactType.Document,
          },
        })
      );
      expect(page.total).toBe(population);
      expect(page.items).toHaveLength(1);
    });

    it("serves the same sort once the request narrows the population", async () => {
      const { status, body } = await callDocumentsRoute({
        type: DocumentType.Prd,
        limit: "1",
        includeTotal: "true",
        customFieldSortId: fixture.sortFieldId,
      });

      expect(status).toBe(200);
      const page = body.data as { items: { id: string }[]; total: number };
      expect(page.total).toBe(NARROW_COUNT);
      expect(page.items).toHaveLength(1);
    });

    it("serves the same sort when a CUSTOM-FIELD FILTER is the only thing narrowing the population", async () => {
      const { status, body } = await callDocumentsRoute({
        limit: "50",
        includeTotal: "true",
        customFieldSortId: fixture.sortFieldId,
        customFieldFilters: encodeFilters([
          {
            fieldId: fixture.smallKeepFieldId,
            operator: CustomFieldFilterOperator.IsAnyOf,
            values: [SMALL_KEEP_VALUE],
          },
        ]),
      });

      expect(status).toBe(200);
      const page = body.data as { items: { id: string }[]; total: number };
      expect(page.total).toBe(NARROW_COUNT);
      expect([...page.items.map((item) => item.id)].sort()).toEqual(
        [...fixture.narrowArtifactIds].sort()
      );
    });
  });
});
