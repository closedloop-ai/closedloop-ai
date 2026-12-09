import { ArtifactType } from "@repo/api/src/types/artifact";
import { ArtifactDateField } from "@repo/api/src/types/artifact-date-filter";
import { BatchQuerySelectionErrorCode } from "@repo/api/src/types/batch-query-selection";
import {
  CustomFieldEntityType,
  CustomFieldType,
} from "@repo/api/src/types/custom-field";
import { CustomFieldFilterOperator } from "@repo/api/src/types/custom-field-list-query";
import { DocumentStatus, DocumentType } from "@repo/api/src/types/document";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import {
  createTestOrganization,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import {
  BatchSelectionArm,
  resolveBatchSelection,
} from "./batch-selection-resolver";
import { batchDeleteValidator } from "./validators";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const BASE_TIME = new Date("2026-09-20T00:00:00.000Z");
const NOT_IN_ANY_SET = "00000000-0000-4000-8000-00000000dead";

type Corpus = { organizationId: string; viewerId: string };

describeIfDb("batch query selection on the list definition", () => {
  it("selects the predicate's rows minus the rows the reader turned off", async () => {
    const corpus = await seedCorpus();
    const other = await createTestUser(corpus.organizationId);
    const otherOrganizationId = await createTestOrganization();
    const inSet = await seedDocuments(corpus, ["in-1", "in-2", "in-3"]);
    const [deselected] = await seedDocuments(corpus, ["deselected"]);
    await seedDocuments(corpus, ["other assignee"], { assigneeId: other.id });
    await seedDocuments({ ...corpus, organizationId: otherOrganizationId }, [
      "other org",
    ]);
    await withDb((db) =>
      db.artifact.create({
        data: {
          organizationId: corpus.organizationId,
          type: ArtifactType.Session,
          name: "not a document",
          status: DocumentStatus.Draft,
          assigneeId: corpus.viewerId,
        },
        select: { id: true },
      })
    );

    const resolved = await resolveBatchSelection(
      {
        selection: {
          query: { assigneeId: corpus.viewerId },
          excludedIds: [deselected ?? "", NOT_IN_ANY_SET],
        },
      },
      scopeOf(corpus)
    );

    expect(resolved.ok).toBe(true);
    if (!resolved.ok) {
      return;
    }
    expect(resolved.value.arm).toBe(BatchSelectionArm.Query);
    expect([...resolved.value.documentIds].sort()).toEqual([...inSet].sort());
  });

  it("reads the set newest first with an id tiebreak, because the move ranks by it", async () => {
    const corpus = await seedCorpus();
    const [oldest] = await seedDocuments(corpus, ["oldest"], {
      createdAt: BASE_TIME,
    });
    const tied = await seedDocuments(corpus, ["tied-a", "tied-b"], {
      createdAt: new Date(BASE_TIME.getTime() + 60_000),
    });

    const resolved = await resolveBatchSelection(
      { selection: { query: { assigneeId: corpus.viewerId } } },
      scopeOf(corpus)
    );

    expect(resolved.ok ? resolved.value.documentIds : resolved.error).toEqual([
      ...[...tied].sort().reverse(),
      oldest,
    ]);
  });

  it("resolves only the rows inside a date window", async () => {
    const corpus = await seedCorpus();
    const [inside] = await seedDocuments(corpus, ["inside"], {
      createdAt: new Date("2026-03-15T00:00:00.000Z"),
    });
    await seedDocuments(corpus, ["before"], {
      createdAt: new Date("2026-03-01T00:00:00.000Z"),
    });
    await seedDocuments(corpus, ["after"], {
      createdAt: new Date("2026-04-01T00:00:00.000Z"),
    });
    const body = batchDeleteValidator.parse({
      selection: {
        query: {
          dateField: ArtifactDateField.CreatedAt,
          dateFrom: "2026-03-10T00:00:00.000Z",
          dateTo: "2026-03-20T00:00:00.000Z",
        },
      },
    });

    const resolved = await resolveBatchSelection(body, scopeOf(corpus));

    expect(resolved.ok ? resolved.value.documentIds : resolved.error).toEqual([
      inside,
    ]);
  });

  it("resolves a selection exactly on the ceiling and refuses one past it with the measured total", async () => {
    const corpus = await seedCorpus();
    const ids = await seedDocuments(
      corpus,
      Array.from({ length: 502 }, (_, index) => `bulk-${index}`)
    );
    const query = { assigneeId: corpus.viewerId };

    const onCeiling = await resolveBatchSelection(
      { selection: { query, excludedIds: [ids[0] ?? "", ids[1] ?? ""] } },
      scopeOf(corpus)
    );
    const pastCeiling = await resolveBatchSelection(
      { selection: { query } },
      scopeOf(corpus)
    );

    expect(onCeiling.ok ? onCeiling.value.documentIds.length : 0).toBe(500);
    expect(pastCeiling.ok ? pastCeiling.value : pastCeiling.error).toEqual(
      expect.objectContaining({
        code: BatchQuerySelectionErrorCode.SelectionTooLarge,
        details: { limit: 500, resolvedTotal: 502 },
      })
    );
  });

  it("refuses a predicate that matches nothing rather than applying an empty batch", async () => {
    const corpus = await seedCorpus();

    const resolved = await resolveBatchSelection(
      { selection: { query: { assigneeId: corpus.viewerId } } },
      scopeOf(corpus)
    );

    expect(resolved.ok ? resolved.value : resolved.error.code).toBe(
      BatchQuerySelectionErrorCode.SelectionEmpty
    );
  });

  it("narrows a custom-field facet by the deselected row instead of replacing it", async () => {
    const corpus = await seedCorpus();
    const faceted = await seedDocuments(corpus, ["tier-a", "tier-b", "tier-c"]);
    await seedDocuments(corpus, ["untiered"]);
    const facet = await seedEnumFacet(corpus, faceted);
    const body = batchDeleteValidator.parse({
      selection: {
        query: {
          customFieldFilters: [
            {
              fieldId: facet.fieldId,
              operator: CustomFieldFilterOperator.IsAnyOf,
              values: [facet.optionId],
            },
          ],
        },
        excludedIds: [faceted[2]],
      },
    });

    const resolved = await resolveBatchSelection(body, scopeOf(corpus));

    expect(
      resolved.ok ? [...resolved.value.documentIds].sort() : resolved.error
    ).toEqual([faceted[0], faceted[1]].sort());
  });

  it("binds the favorites facet to the caller", async () => {
    const corpus = await seedCorpus();
    const other = await createTestUser(corpus.organizationId);
    const [mine, theirs] = await seedDocuments(corpus, ["mine", "theirs"]);
    await withDb((db) =>
      db.favoriteArtifact.createMany({
        data: [
          { userId: corpus.viewerId, artifactId: mine ?? "" },
          { userId: other.id, artifactId: theirs ?? "" },
        ],
      })
    );

    const resolved = await resolveBatchSelection(
      { selection: { query: { favoritesOnly: true } } },
      scopeOf(corpus)
    );

    expect(resolved.ok ? resolved.value.documentIds : resolved.error).toEqual([
      mine,
    ]);
  });
});

function scopeOf(corpus: Corpus) {
  return {
    organizationId: corpus.organizationId,
    viewerUserId: corpus.viewerId,
  };
}

async function seedCorpus(): Promise<Corpus> {
  const organizationId = await createTestOrganization();
  const viewer = await createTestUser(organizationId);
  return { organizationId, viewerId: viewer.id };
}

async function seedDocuments(
  corpus: Corpus,
  names: readonly string[],
  overrides: { assigneeId?: string; createdAt?: Date } = {}
): Promise<string[]> {
  const createdAt = overrides.createdAt ?? BASE_TIME;
  const rows = await withDb((db) =>
    db.artifact.createManyAndReturn({
      data: names.map((name) => ({
        organizationId: corpus.organizationId,
        type: ArtifactType.Document,
        subtype: DocumentType.Prd,
        name,
        status: DocumentStatus.Draft,
        assigneeId: overrides.assigneeId ?? corpus.viewerId,
        createdAt,
        updatedAt: createdAt,
      })),
      select: { id: true, name: true },
    })
  );
  const idByName = new Map(rows.map((row) => [row.name, row.id]));
  return names.map((name) => idByName.get(name) ?? "");
}

async function seedEnumFacet(
  corpus: Corpus,
  entityIds: readonly string[]
): Promise<{ fieldId: string; optionId: string }> {
  const field = await withDb((db) =>
    db.customField.create({
      data: {
        organizationId: corpus.organizationId,
        name: "Tier",
        fieldType: CustomFieldType.Enum,
        entityTypes: [CustomFieldEntityType.Document],
        showInTable: true,
        isSortable: true,
        isSearchable: true,
      },
      select: { id: true },
    })
  );
  const option = await withDb((db) =>
    db.customFieldEnumOption.create({
      data: { customFieldId: field.id, name: "Tier 1", sortOrder: 1 },
      select: { id: true },
    })
  );
  await withDb((db) =>
    db.customFieldValue.createMany({
      data: entityIds.map((entityId) => ({
        customFieldId: field.id,
        organizationId: corpus.organizationId,
        entityType: CustomFieldEntityType.Document,
        entityId,
        enumValueId: option.id,
        multiEnumValueIds: [],
        peopleValueIds: [],
      })),
    })
  );
  return { fieldId: field.id, optionId: option.id };
}
