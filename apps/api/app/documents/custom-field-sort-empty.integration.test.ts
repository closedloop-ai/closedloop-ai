import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  CustomFieldEntityType,
  CustomFieldType,
} from "@repo/api/src/types/custom-field";
import { CustomFieldSortDirection } from "@repo/api/src/types/custom-field-list-query";
import { DocumentStatus, DocumentType } from "@repo/api/src/types/document";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestOrganization } from "@/__tests__/utils/db-helpers";
import { documentListRead } from "./document-list-read";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

type SortFixture = {
  organizationId: string;
  textFieldId: string;
  multiEnumFieldId: string;
  alphaId: string;
  zuluId: string;
  emptyStringId: string;
  missingId: string;
};

async function seedSortFixture(): Promise<SortFixture> {
  const organizationId = await createTestOrganization();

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

  const textField = await makeField("Owner", CustomFieldType.Text);
  const multiEnumField = await makeField("Tags", CustomFieldType.MultiEnum);

  const makeArtifact = async (name: string) => {
    const artifact = await withDb((db) =>
      db.artifact.create({
        data: {
          organizationId,
          type: ArtifactType.Document,
          subtype: DocumentType.Prd,
          name,
          status: DocumentStatus.Draft,
        },
        select: { id: true },
      })
    );
    return artifact.id;
  };

  const alphaId = await makeArtifact("alpha-doc");
  const zuluId = await makeArtifact("zulu-doc");
  const emptyStringId = await makeArtifact("empty-doc");
  const missingId = await makeArtifact("missing-doc");

  const setText = async (entityId: string, value: string) => {
    await withDb((db) =>
      db.customFieldValue.create({
        data: {
          customFieldId: textField.id,
          organizationId,
          entityType: CustomFieldEntityType.Document,
          entityId,
          textValue: value,
          displayValue: value,
          multiEnumValueIds: [],
          peopleValueIds: [],
        },
      })
    );
  };

  await setText(alphaId, "alpha");
  await setText(zuluId, "zulu");
  await setText(emptyStringId, "");

  const setTags = async (entityId: string, ids: string[], display: string) => {
    await withDb((db) =>
      db.customFieldValue.create({
        data: {
          customFieldId: multiEnumField.id,
          organizationId,
          entityType: CustomFieldEntityType.Document,
          entityId,
          multiEnumValueIds: ids,
          peopleValueIds: [],
          displayValue: display,
        },
      })
    );
  };
  await setTags(alphaId, ["11111111-1111-4111-8111-111111111111"], "Alpha Tag");
  await setTags(zuluId, ["22222222-2222-4222-8222-222222222222"], "Zulu Tag");
  await setTags(emptyStringId, [], "");

  return {
    organizationId,
    textFieldId: textField.id,
    multiEnumFieldId: multiEnumField.id,
    alphaId,
    zuluId,
    emptyStringId,
    missingId,
  };
}

async function dropSortFixture(organizationId: string): Promise<void> {
  await withDb(async (db) => {
    await db.customFieldValue.deleteMany({ where: { organizationId } });
    await db.customField.deleteMany({ where: { organizationId } });
    await db.artifact.deleteMany({ where: { organizationId } });
    await db.organization.delete({ where: { id: organizationId } });
  });
}

describeIfDb("custom-field sort and empty values (ISS-7211 review)", () => {
  let fixture: SortFixture;

  beforeAll(async () => {
    fixture = await seedSortFixture();
  });

  afterAll(async () => {
    if (fixture) {
      await dropSortFixture(fixture.organizationId);
    }
  });

  const orderBy = async (
    fieldId: string,
    direction: (typeof CustomFieldSortDirection)[keyof typeof CustomFieldSortDirection],
    candidateIds: string[]
  ): Promise<string[]> =>
    (
      await documentListRead.findAllDocuments({
        organizationId: fixture.organizationId,
        artifactIds: candidateIds,
        customFieldSort: { fieldId, direction },
      })
    ).map((document) => document.id);

  it("sorts an empty TEXT value to the END ascending, beside the missing row", async () => {
    const ordered = await orderBy(
      fixture.textFieldId,
      CustomFieldSortDirection.Asc,
      [
        fixture.zuluId,
        fixture.emptyStringId,
        fixture.alphaId,
        fixture.missingId,
      ]
    );

    expect(ordered.slice(0, 2)).toEqual([fixture.alphaId, fixture.zuluId]);
    expect(ordered.slice(2).sort()).toEqual(
      [fixture.emptyStringId, fixture.missingId].sort()
    );
  });

  it("keeps the empty TEXT value at the END descending too", async () => {
    const ordered = await orderBy(
      fixture.textFieldId,
      CustomFieldSortDirection.Desc,
      [
        fixture.alphaId,
        fixture.emptyStringId,
        fixture.zuluId,
        fixture.missingId,
      ]
    );

    expect(ordered.slice(0, 2)).toEqual([fixture.zuluId, fixture.alphaId]);
    expect(ordered.slice(2).sort()).toEqual(
      [fixture.emptyStringId, fixture.missingId].sort()
    );
  });

  it("sorts an empty MULTI_ENUM selection to the END ascending", async () => {
    const ordered = await orderBy(
      fixture.multiEnumFieldId,
      CustomFieldSortDirection.Asc,
      [fixture.zuluId, fixture.emptyStringId, fixture.alphaId]
    );

    expect(ordered).toEqual([
      fixture.alphaId,
      fixture.zuluId,
      fixture.emptyStringId,
    ]);
  });
});
