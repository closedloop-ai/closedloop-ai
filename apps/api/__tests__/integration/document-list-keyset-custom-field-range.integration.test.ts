import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  CustomFieldEntityType,
  CustomFieldType,
} from "@repo/api/src/types/custom-field";
import { DocumentStatus, DocumentType } from "@repo/api/src/types/document";
import { ListPageMode } from "@repo/api/src/types/list-page-contract";
import {
  LIST_QUERY_EXPRESSION_VERSION,
  type ListFilterClause,
  ListFilterOperator,
  ListQueryRefusal,
} from "@repo/api/src/types/list-query-expression";
import { LIST_QUERY_CUSTOM_FIELD_PREFIX } from "@repo/api/src/types/list-query-fields";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { beforeAll, describe, expect, it } from "vitest";
import { createTestOrganization } from "@/__tests__/utils/db-helpers";
import { readDocumentListKeyset } from "@/app/documents/document-list-keyset";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

describeIfDb("document list keyset custom-field ranges (ISS-13111)", () => {
  let organizationId: string;
  let numberField: string;
  let dateField: string;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    organizationId = await createTestOrganization();
    numberField = await createField(CustomFieldType.Number, "Estimate");
    dateField = await createField(CustomFieldType.Date, "Due");
    for (const name of ["low", "mid", "high", "none"]) {
      const artifact = await withDb((db) =>
        db.artifact.create({
          data: {
            organizationId,
            type: ArtifactType.Document,
            subtype: DocumentType.Doc,
            status: DocumentStatus.Draft,
            name,
          },
          select: { id: true },
        })
      );
      ids[name] = artifact.id;
    }
    const values: [string, number, string][] = [
      ["low", 1, "2026-01-01T00:00:00.000Z"],
      ["mid", 5, "2026-02-01T00:00:00.000Z"],
      ["high", 9, "2026-03-01T00:00:00.000Z"],
    ];
    for (const [name, numberValue, dateValue] of values) {
      await setValue(numberField, name, { numberValue });
      await setValue(dateField, name, { dateValue: new Date(dateValue) });
    }
  });

  async function createField(fieldType: CustomFieldType, name: string) {
    const field = await withDb((db) =>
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
    return `${LIST_QUERY_CUSTOM_FIELD_PREFIX}${field.id}`;
  }

  async function setValue(
    field: string,
    name: string,
    value: { numberValue?: number; dateValue?: Date }
  ) {
    await withDb((db) =>
      db.customFieldValue.create({
        data: {
          customFieldId: field.slice(LIST_QUERY_CUSTOM_FIELD_PREFIX.length),
          organizationId,
          entityType: CustomFieldEntityType.Document,
          entityId: ids[name] ?? "",
          multiEnumValueIds: [],
          peopleValueIds: [],
          ...value,
        },
      })
    );
  }

  async function names(filter: ListFilterClause) {
    const read = await readDocumentListKeyset(
      {
        pageMode: ListPageMode.Keyset,
        limit: 25,
        listQuery: {
          version: LIST_QUERY_EXPRESSION_VERSION,
          filters: [filter],
        },
      },
      { organizationId }
    );
    if (!(read.ok && "items" in read.body)) {
      return { refused: read.ok ? undefined : read.refused.code };
    }
    const byId = new Map(Object.entries(ids).map(([name, id]) => [id, name]));
    return {
      names: read.body.items.map((item) => byId.get(item.id)).sort(),
    };
  }

  it("keeps a number range's held values inside both inclusive bounds", async () => {
    expect(
      await names({
        field: numberField,
        operator: ListFilterOperator.IsBetween,
        min: "1",
        max: "5",
      })
    ).toEqual({ names: ["low", "mid"] });
  });

  it("also admits a document with no value when includeEmpty is set", async () => {
    expect(
      await names({
        field: numberField,
        operator: ListFilterOperator.IsBetween,
        min: "5",
        includeEmpty: true,
      })
    ).toEqual({ names: ["high", "mid", "none"] });
  });

  it("ranges a date field by instant", async () => {
    expect(
      await names({
        field: dateField,
        operator: ListFilterOperator.IsBetween,
        min: "2026-01-15T00:00:00.000Z",
        max: "2026-03-01T00:00:00.000Z",
      })
    ).toEqual({ names: ["high", "mid"] });
  });

  it("keeps a date range's empty document like the complete read", async () => {
    expect(
      await names({
        field: dateField,
        operator: ListFilterOperator.IsBetween,
        min: "2026-02-01T00:00:00.000Z",
        includeEmpty: true,
      })
    ).toEqual({ names: ["high", "mid", "none"] });
  });

  it("refuses a bound that is not a number", async () => {
    expect(
      await names({
        field: numberField,
        operator: ListFilterOperator.IsBetween,
        min: "five",
      })
    ).toEqual({ refused: ListQueryRefusal.Malformed });
  });
});
