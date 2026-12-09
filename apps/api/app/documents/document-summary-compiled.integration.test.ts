import { ArtifactType, LinkType } from "@repo/api/src/types/artifact";
import {
  AttributionRelationshipKind,
  OperationEvidenceOutcome,
  OperationKind,
  OperationSource,
} from "@repo/api/src/types/attribution-evidence";
import {
  CustomFieldEntityType,
  CustomFieldType,
  ReferenceTargetSource,
} from "@repo/api/src/types/custom-field";
import {
  CustomFieldFilterOperator,
  CustomFieldQueryRejection,
} from "@repo/api/src/types/custom-field-list-query";
import { DocumentStatus, DocumentType } from "@repo/api/src/types/document";
import type { DocumentListSummary } from "@repo/api/src/types/document-list-summary";
import {
  LIST_QUERY_EXPRESSION_VERSION,
  type ListFilterClause,
  ListFilterOperator,
  type ListQueryExpression,
} from "@repo/api/src/types/list-query-expression";
import { LIST_QUERY_CUSTOM_FIELD_PREFIX } from "@repo/api/src/types/list-query-fields";
import { Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { readDocumentListPage } from "@/__tests__/support/documents/document-list-page.test-db";
import {
  createTestOrganization,
  createTestSessionDetail,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import {
  readScopedCostPopulation,
  withScopedCostPredicate,
} from "./document-cost-population";
import type { DocumentListQueryOptions } from "./document-list-options";
import type { DocumentMetricScopeQuery } from "./document-metric-scope";
import { documentSummaryService } from "./document-summary-service";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const DAY_MS = 86_400_000;
const NOW = new Date("2026-09-20T12:00:00.000Z");
const TREND_START = new Date("2026-09-07T00:00:00.000Z");
const DOCUMENT_TYPES = [DocumentType.Prd, DocumentType.Doc];

type Seeded = {
  organizationId: string;
  viewerId: string;
  otherOrganizationId: string;
  foreignFieldId: string;
  fieldId: string;
  optionId: string;
  numberFieldId: string;
  peopleFieldId: string;
  referenceFieldId: string;
  tagId: string;
  ids: Record<string, string>;
};

describeIfDb(
  "document summary on the list definition (ISS-13034 T-1.14)",
  () => {
    let seeded: Seeded;

    beforeAll(async () => {
      seeded = await seedSummaryCorpus();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("counts each sub-metric over the list's population, on either side of its condition", async () => {
      const summary = await summarize({
        organizationId: seeded.organizationId,
        types: DOCUMENT_TYPES,
      });

      expect({
        total: summary.total,
        producedByAgentSessions: summary.producedByAgentSessions,
        updatedInWindow: summary.updatedInWindow,
        neverEdited: summary.neverEdited,
        windowDays: summary.windowDays,
      }).toEqual({
        total: 4,
        producedByAgentSessions: 1,
        updatedInWindow: 2,
        neverEdited: 2,
        windowDays: 7,
      });
    });

    it("bins the trendlines over the same cohort, including the current partial UTC day", async () => {
      const summary = await summarize({
        organizationId: seeded.organizationId,
        types: DOCUMENT_TYPES,
      });

      const empty = new Array(14).fill(0);
      expect(summary.trendlines).toEqual({
        startDate: TREND_START.toISOString(),
        endDate: NOW.toISOString(),
        total: withBins(empty, { 5: 1, 7: 1, 11: 1 }),
        producedByAgentSessions: withBins(empty, { 11: 1 }),
        updatedInWindow: withBins(empty, { 5: 1, 7: 1, 13: 1 }),
      });
    });

    it.each<[string, Omit<DocumentListQueryOptions, "organizationId">]>([
      ["the document types", { types: DOCUMENT_TYPES }],
      ["a tag", { tagIds: [] }],
      ["favorites", { favoritesOnly: true }],
      ["owners with Unassigned", { includeUnassigned: true }],
      ["a custom-field facet", {}],
      ["a search term", { search: "fresh" }],
      ["an exact cohort", {}],
    ])("equals the list total for %s (AC-013)", async (label, extra) => {
      const options = scopedOptions(label, extra);
      const summary = await summarize({
        ...options,
        organizationId: seeded.organizationId,
      });
      const page = await readDocumentListPage({
        ...options,
        organizationId: seeded.organizationId,
        viewerUserId: seeded.viewerId,
        limit: 1,
      });
      expect(summary.total).toBe(page.total);
    });

    it("intersects an exact cohort with the organization and acknowledges an empty one", async () => {
      const foreign = await summarize({
        organizationId: seeded.organizationId,
        artifactIds: [seeded.ids.otherOrg ?? "", seeded.ids.fresh ?? ""],
      });
      const empty = await summarize({
        organizationId: seeded.organizationId,
        artifactIds: [],
      });

      expect(foreign.total).toBe(1);
      expect({ total: empty.total, applied: empty.appliedArtifactIds }).toEqual(
        {
          total: 0,
          applied: [],
        }
      );
    });

    it("floors a nonsensical window rather than counting a future-only slice", async () => {
      const summary = await summarize(
        { organizationId: seeded.organizationId, types: DOCUMENT_TYPES },
        0
      );

      expect({
        windowDays: summary.windowDays,
        updatedInWindow: summary.updatedInWindow,
      }).toEqual({ windowDays: 1, updatedInWindow: 1 });
    });

    it("refuses another organization's custom field rather than counting it", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(NOW);
      const result = await documentSummaryService.summarizeScope(
        {
          organizationId: seeded.organizationId,
          customFieldFilters: [
            {
              fieldId: seeded.foreignFieldId,
              operator: CustomFieldFilterOperator.IsNotEmpty,
            },
          ],
        },
        seeded.viewerId
      );

      expect(result).toEqual({
        ok: false,
        error: CustomFieldQueryRejection.UnknownField,
      });
    });

    it.each(["number range", "people", "reference"])(
      "ISS-13669 PRD-798 L-03 scopes summary and cost population by %s",
      async (kind) => {
        let filter: ListFilterClause;
        if (kind === "number range") {
          filter = {
            field: `${LIST_QUERY_CUSTOM_FIELD_PREFIX}${seeded.numberFieldId}`,
            operator: ListFilterOperator.IsBetween,
            min: 7,
            max: 7,
            includeEmpty: true,
          };
        } else if (kind === "people") {
          filter = {
            field: `${LIST_QUERY_CUSTOM_FIELD_PREFIX}${seeded.peopleFieldId}`,
            operator: ListFilterOperator.IsAnyOf,
            values: [seeded.viewerId],
          };
        } else {
          filter = {
            field: `${LIST_QUERY_CUSTOM_FIELD_PREFIX}${seeded.referenceFieldId}`,
            operator: ListFilterOperator.IsAnyOf,
            values: [seeded.ids.stale ?? ""],
          };
        }
        const expression: ListQueryExpression = {
          version: LIST_QUERY_EXPRESSION_VERSION,
          filters: [filter],
        };
        const summary = await summarize({
          organizationId: seeded.organizationId,
          types: DOCUMENT_TYPES,
          listQuery: expression,
        });
        const population = await readScopedCostPopulation(
          seeded.organizationId,
          seeded.viewerId,
          { types: DOCUMENT_TYPES, listQuery: expression },
          NOW
        );
        const aggregate = await withScopedCostPredicate(
          seeded.organizationId,
          seeded.viewerId,
          { types: DOCUMENT_TYPES, listQuery: expression },
          NOW,
          async (populationSql) => {
            const [row] = await withDb((db) =>
              db.$queryRaw<{ total: number }[]>(Prisma.sql`
                SELECT count(*)::int AS total FROM (${populationSql}) p
              `)
            );
            return Number(row?.total ?? 0);
          }
        );

        const expectedIds =
          kind === "number range"
            ? [
                seeded.ids.fresh ?? "",
                seeded.ids.unproduced ?? "",
                seeded.ids.foreignProduced ?? "",
              ].sort()
            : [seeded.ids.fresh ?? ""];
        expect({
          total: summary.total,
          produced: summary.producedByAgentSessions,
          updated: summary.updatedInWindow,
        }).toEqual({
          total: expectedIds.length,
          produced: 1,
          updated: kind === "number range" ? 2 : 1,
        });
        expect(population).toEqual({ ok: true, value: expectedIds });
        expect(aggregate).toEqual({ ok: true, value: expectedIds.length });
      }
    );

    function scopedOptions(
      label: string,
      extra: Omit<DocumentListQueryOptions, "organizationId">
    ): Omit<DocumentListQueryOptions, "organizationId"> {
      if (label === "a tag") {
        return { tagIds: [seeded.tagId] };
      }
      if (label === "owners with Unassigned") {
        return { assigneeIds: [seeded.viewerId], includeUnassigned: true };
      }
      if (label === "a custom-field facet") {
        return {
          customFieldFilters: [
            {
              fieldId: seeded.fieldId,
              operator: CustomFieldFilterOperator.IsAnyOf,
              values: [seeded.optionId],
            },
          ],
        };
      }
      if (label === "an exact cohort") {
        return {
          artifactIds: [seeded.ids.fresh ?? "", seeded.ids.stale ?? ""],
        };
      }
      return extra;
    }

    async function summarize(
      query: DocumentMetricScopeQuery,
      windowDays?: number
    ): Promise<DocumentListSummary> {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(NOW);
      const result = await documentSummaryService.summarizeScope(
        query,
        seeded.viewerId,
        windowDays
      );
      vi.useRealTimers();
      if (!result.ok) {
        throw new Error(`summary refused: ${result.error}`);
      }
      return result.value;
    }
  }
);

function withBins(
  empty: readonly number[],
  bins: Readonly<Record<number, number>>
): number[] {
  return empty.map((value, index) => bins[index] ?? value);
}

function ago(days: number): Date {
  return new Date(NOW.getTime() - days * DAY_MS);
}

async function seedSummaryCorpus(): Promise<Seeded> {
  const organizationId = await createTestOrganization();
  const otherOrganizationId = await createTestOrganization();
  const viewer = await createTestUser(organizationId);
  const otherUser = await createTestUser(otherOrganizationId);
  const session = await createTestSessionDetail({
    organizationId,
    userId: viewer.id,
    label: "summary",
  });
  const foreignSession = await createTestSessionDetail({
    organizationId: otherOrganizationId,
    userId: otherUser.id,
    label: "summary-foreign",
  });
  const document = (
    name: string,
    data: {
      organizationId?: string;
      subtype?: DocumentType;
      createdAt: Date;
      updatedAt: Date;
      latestVersion?: number;
      assigneeId?: string;
    }
  ) =>
    withDb(async (db) => {
      const created = await db.artifact.create({
        data: {
          organizationId: data.organizationId ?? organizationId,
          type: ArtifactType.Document,
          subtype: data.subtype ?? DocumentType.Prd,
          name,
          status: DocumentStatus.Draft,
          assigneeId: data.assigneeId ?? null,
          createdAt: data.createdAt,
          updatedAt: data.updatedAt,
        },
        select: { id: true },
      });
      if (data.latestVersion !== undefined) {
        await db.documentDetail.create({
          data: {
            artifactId: created.id,
            latestVersion: data.latestVersion,
            repositorySnapshot: {},
          },
          select: { artifactId: true },
        });
      }
      return created.id;
    });
  const evidence = (
    agentSessionId: string,
    targetArtifactId: string,
    kind: {
      relationshipKind: AttributionRelationshipKind;
      operationKind: OperationKind;
    },
    evidenceOrganizationId = organizationId
  ) =>
    withDb((db) =>
      db.agentSessionOperationEvidence.create({
        data: {
          organizationId: evidenceOrganizationId,
          agentSessionId,
          claimKey: `summary:${targetArtifactId}`,
          targetArtifactId,
          ...kind,
          outcome: OperationEvidenceOutcome.Committed,
          source: OperationSource.Mcp,
          extractorVersion: 1,
          policyVersion: 1,
        },
      })
    );
  const created = {
    relationshipKind: AttributionRelationshipKind.Creation,
    operationKind: OperationKind.Create,
  };
  const ids: Record<string, string> = {
    fresh: await document("fresh plan", {
      createdAt: ago(2),
      updatedAt: new Date(NOW.getTime() - 3_600_000),
      latestVersion: 1,
      assigneeId: viewer.id,
    }),
    stale: await document("stale plan", {
      createdAt: ago(40),
      updatedAt: ago(20),
      latestVersion: 3,
    }),
    unproduced: await document("unproduced doc", {
      subtype: DocumentType.Doc,
      createdAt: ago(6),
      updatedAt: ago(6),
      latestVersion: 1,
    }),
    foreignProduced: await document("foreign produced", {
      createdAt: ago(8),
      updatedAt: ago(8),
      assigneeId: viewer.id,
    }),
    feature: await document("fresh feature", {
      subtype: DocumentType.Feature,
      createdAt: ago(1),
      updatedAt: ago(1),
      latestVersion: 1,
    }),
    otherOrg: await document("fresh other org", {
      organizationId: otherOrganizationId,
      createdAt: ago(1),
      updatedAt: ago(1),
      latestVersion: 1,
    }),
  };
  await evidence(session, ids.fresh ?? "", created);
  await evidence(session, ids.stale ?? "", {
    relationshipKind: AttributionRelationshipKind.Revision,
    operationKind: OperationKind.UpdateFields,
  });
  await withDb((db) =>
    db.artifactLink.create({
      data: {
        organizationId,
        sourceId: session,
        targetId: ids.unproduced ?? "",
        linkType: LinkType.Produces,
        createdAt: ago(1),
      },
    })
  );
  await evidence(
    foreignSession,
    ids.foreignProduced ?? "",
    created,
    otherOrganizationId
  );
  const tag = await withDb((db) =>
    db.tag.create({
      data: {
        organizationId,
        name: "red",
        color: "red",
        createdById: viewer.id,
      },
      select: { id: true },
    })
  );
  await withDb((db) =>
    db.tagArtifact.create({
      data: { tagId: tag.id, artifactId: ids.stale ?? "" },
    })
  );
  await withDb((db) =>
    db.favoriteArtifact.create({
      data: { userId: viewer.id, artifactId: ids.fresh ?? "" },
    })
  );
  const field = (owner: string) =>
    withDb((db) =>
      db.customField.create({
        data: {
          organizationId: owner,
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
  const tier = await field(organizationId);
  const foreignField = await field(otherOrganizationId);
  const numberField = await withDb((db) =>
    db.customField.create({
      data: {
        organizationId,
        name: "Score",
        fieldType: CustomFieldType.Number,
        entityTypes: [CustomFieldEntityType.Document],
        showInTable: true,
        isSortable: true,
        isSearchable: true,
      },
      select: { id: true },
    })
  );
  const peopleField = await withDb((db) =>
    db.customField.create({
      data: {
        organizationId,
        name: "Reviewer",
        fieldType: CustomFieldType.People,
        entityTypes: [CustomFieldEntityType.Document],
        showInTable: true,
        isSortable: false,
        isSearchable: true,
      },
      select: { id: true },
    })
  );
  const referenceField = await withDb((db) =>
    db.customField.create({
      data: {
        organizationId,
        name: "Related plan",
        fieldType: CustomFieldType.Reference,
        entityTypes: [CustomFieldEntityType.Document],
        referenceTargetSources: [ReferenceTargetSource.Artifact],
        showInTable: true,
        isSortable: false,
        isSearchable: true,
      },
      select: { id: true },
    })
  );
  const option = await withDb((db) =>
    db.customFieldEnumOption.create({
      data: { customFieldId: tier.id, name: "Tier 1", sortOrder: 1 },
      select: { id: true },
    })
  );
  await withDb((db) =>
    db.customFieldValue.create({
      data: {
        customFieldId: tier.id,
        organizationId,
        entityType: CustomFieldEntityType.Document,
        entityId: ids.unproduced ?? "",
        enumValueId: option.id,
        multiEnumValueIds: [],
        peopleValueIds: [],
      },
    })
  );
  await withDb((db) =>
    db.customFieldValue.create({
      data: {
        customFieldId: numberField.id,
        organizationId,
        entityType: CustomFieldEntityType.Document,
        entityId: ids.stale ?? "",
        numberValue: 2,
        multiEnumValueIds: [],
        peopleValueIds: [],
      },
    })
  );
  await withDb((db) =>
    db.customFieldValue.create({
      data: {
        customFieldId: numberField.id,
        organizationId,
        entityType: CustomFieldEntityType.Document,
        entityId: ids.fresh ?? "",
        numberValue: 7,
        multiEnumValueIds: [],
        peopleValueIds: [],
      },
    })
  );
  await withDb((db) =>
    db.customFieldValue.create({
      data: {
        customFieldId: peopleField.id,
        organizationId,
        entityType: CustomFieldEntityType.Document,
        entityId: ids.fresh ?? "",
        multiEnumValueIds: [],
        peopleValueIds: [viewer.id],
      },
    })
  );
  const referenceValue = await withDb((db) =>
    db.customFieldValue.create({
      data: {
        customFieldId: referenceField.id,
        organizationId,
        entityType: CustomFieldEntityType.Document,
        entityId: ids.fresh ?? "",
        multiEnumValueIds: [],
        peopleValueIds: [],
      },
      select: { id: true },
    })
  );
  await withDb((db) =>
    db.customFieldValueReference.create({
      data: {
        customFieldValueId: referenceValue.id,
        targetArtifactId: ids.stale ?? "",
      },
    })
  );
  return {
    organizationId,
    viewerId: viewer.id,
    otherOrganizationId,
    foreignFieldId: foreignField.id,
    fieldId: tier.id,
    optionId: option.id,
    numberFieldId: numberField.id,
    peopleFieldId: peopleField.id,
    referenceFieldId: referenceField.id,
    tagId: tag.id,
    ids,
  };
}
