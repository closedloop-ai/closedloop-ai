import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  CustomFieldEntityType,
  CustomFieldType,
} from "@repo/api/src/types/custom-field";
import {
  CustomFieldFilterOperator,
  CustomFieldQueryRejection,
} from "@repo/api/src/types/custom-field-list-query";
import { DocumentStatus, DocumentType } from "@repo/api/src/types/document";
import type { DocumentCostScope } from "@repo/api/src/types/document-costs";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { beforeAll, describe, expect, it } from "vitest";
import { readDocumentListPage } from "@/__tests__/support/documents/document-list-page.test-db";
import {
  createTestOrganization,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { readScopedCostPopulation } from "./document-cost-population";
import { documentCostScopeService } from "./document-cost-scope-service";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const ROWS = 24;
const NOW = new Date();

type Seeded = {
  organizationId: string;
  viewerId: string;
  ownerTwoId: string;
  redTagId: string;
  fieldId: string;
  foreignFieldId: string;
  highOptionId: string;
  prdIds: string[];
  featureId: string;
  otherOrgIds: string[];
};

describeIfDb("scoped cost population (ISS-13034 T-1.13)", () => {
  let seeded: Seeded;

  beforeAll(async () => {
    seeded = await seedCostPopulation();
  });

  const facets: [string, (index: number) => boolean][] = [
    ["a tag", (index) => index % 3 !== 0],
    ["favorites", (index) => index % 5 !== 0],
    ["owners with Unassigned", (index) => index % 4 !== 2],
    ["a custom-field facet", (index) => index % 7 !== 0],
  ];

  it.each(facets)(
    "prices exactly the organization's rows the list serves for %s",
    async (label, matches) => {
      const scope = facetScope(label);
      const population = await readPopulation(scope);
      const page = await readDocumentListPage({
        ...scope,
        types: [DocumentType.Prd],
        organizationId: seeded.organizationId,
        viewerUserId: seeded.viewerId,
      });

      const expected = seeded.prdIds.filter((_, index) => matches(index));
      expect(population).toEqual([...expected].sort());
      expect([...page.items.map((item) => item.id)].sort()).toEqual(population);
    }
  );

  it("reads PRDs, plans and docs when the scope names no type", async () => {
    expect(await readPopulation({})).toEqual([...seeded.prdIds].sort());
    expect(await readPopulation({ types: [DocumentType.Feature] })).toEqual([
      seeded.featureId,
    ]);
  });

  it("intersects an exact cohort with the organization and the subtypes", async () => {
    const [first, second] = seeded.prdIds;
    expect(
      await readPopulation({
        artifactIds: [
          first ?? "",
          second ?? "",
          seeded.featureId,
          ...seeded.otherOrgIds,
        ],
      })
    ).toEqual([first, second].sort());
    expect(await readPopulation({ artifactIds: [] })).toEqual([]);
  });

  it("refuses another organization's custom field rather than counting it", async () => {
    const result = await documentCostScopeService.read(
      seeded.organizationId,
      seeded.viewerId,
      {
        artifactIds: [],
        scope: {
          customFieldFilters: [
            {
              fieldId: seeded.foreignFieldId,
              operator: CustomFieldFilterOperator.IsNotEmpty,
            },
          ],
        },
      }
    );

    expect(result).toEqual({
      ok: false,
      error: CustomFieldQueryRejection.UnknownField,
    });
  });

  function facetScope(label: string): DocumentCostScope {
    if (label === "a tag") {
      return { tagIds: [seeded.redTagId] };
    }
    if (label === "favorites") {
      return { favoritesOnly: true };
    }
    if (label === "owners with Unassigned") {
      return {
        assigneeIds: [seeded.viewerId, seeded.ownerTwoId],
        includeUnassigned: true,
      };
    }
    return {
      customFieldFilters: [
        {
          fieldId: seeded.fieldId,
          operator: CustomFieldFilterOperator.IsAnyOf,
          values: [seeded.highOptionId],
        },
      ],
    };
  }

  async function readPopulation(scope: DocumentCostScope): Promise<string[]> {
    const result = await readScopedCostPopulation(
      seeded.organizationId,
      seeded.viewerId,
      scope,
      NOW
    );
    if (!result.ok) {
      throw new Error(`cost population refused: ${result.error}`);
    }
    return result.value;
  }
});

async function seedCostPopulation(): Promise<Seeded> {
  const organizationId = await createTestOrganization();
  const otherOrganizationId = await createTestOrganization();
  const viewer = await createTestUser(organizationId);
  const ownerTwo = await createTestUser(organizationId);
  const ownerThree = await createTestUser(organizationId);
  const owners = [viewer.id, ownerTwo.id, ownerThree.id, null];
  const tag = (name: string) =>
    withDb((db) =>
      db.tag.create({
        data: { organizationId, name, color: name, createdById: viewer.id },
        select: { id: true },
      })
    );
  const red = await tag("red");
  const blue = await tag("blue");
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
  const option = (name: string, sortOrder: number) =>
    withDb((db) =>
      db.customFieldEnumOption.create({
        data: { customFieldId: tier.id, name, sortOrder },
        select: { id: true },
      })
    );
  const high = await option("High", 1);
  const low = await option("Low", 2);

  const document = (
    owner: string,
    subtype: DocumentType,
    facets: {
      assigneeId: string | null;
      tagId: string;
      favorite: boolean;
      optionId: string;
    }
  ) =>
    withDb(async (db) => {
      const { id } = await db.artifact.create({
        data: {
          organizationId: owner,
          type: ArtifactType.Document,
          subtype,
          name: `cost-${subtype}`,
          status: DocumentStatus.Draft,
          assigneeId: facets.assigneeId,
        },
        select: { id: true },
      });
      await db.tagArtifact.createMany({
        data: { tagId: facets.tagId, artifactId: id },
      });
      if (facets.favorite) {
        await db.favoriteArtifact.createMany({
          data: { userId: viewer.id, artifactId: id },
        });
      }
      await db.customFieldValue.createMany({
        data: {
          customFieldId: tier.id,
          organizationId: owner,
          entityType: CustomFieldEntityType.Document,
          entityId: id,
          enumValueId: facets.optionId,
          multiEnumValueIds: [],
          peopleValueIds: [],
        },
      });
      return id;
    });
  const matchingEveryFacet = {
    assigneeId: viewer.id,
    tagId: red.id,
    favorite: true,
    optionId: high.id,
  };

  const prdIds: string[] = [];
  for (let index = 0; index < ROWS; index++) {
    prdIds.push(
      await document(organizationId, DocumentType.Prd, {
        assigneeId: owners[index % 4] ?? null,
        tagId: index % 3 === 0 ? blue.id : red.id,
        favorite: index % 5 !== 0,
        optionId: index % 7 === 0 ? low.id : high.id,
      })
    );
  }
  const featureId = await document(
    organizationId,
    DocumentType.Feature,
    matchingEveryFacet
  );
  const otherOrgIds = [
    await document(otherOrganizationId, DocumentType.Prd, matchingEveryFacet),
    await document(otherOrganizationId, DocumentType.Doc, matchingEveryFacet),
  ];
  return {
    organizationId,
    viewerId: viewer.id,
    ownerTwoId: ownerTwo.id,
    redTagId: red.id,
    fieldId: tier.id,
    foreignFieldId: foreignField.id,
    highOptionId: high.id,
    prdIds,
    featureId,
    otherOrgIds,
  };
}
