import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  CustomFieldEntityType,
  CustomFieldType,
} from "@repo/api/src/types/custom-field";
import { DocumentStatus, DocumentType } from "@repo/api/src/types/document";
import {
  LIST_PAGE_EMPTY_GROUP_KEY,
  ListPageMode,
  ListPageView,
} from "@repo/api/src/types/list-page-contract";
import { LIST_QUERY_EXPRESSION_VERSION } from "@repo/api/src/types/list-query-expression";
import { LIST_QUERY_CUSTOM_FIELD_PREFIX } from "@repo/api/src/types/list-query-fields";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { beforeAll, describe, expect, it } from "vitest";
import { createTestOrganization } from "@/__tests__/utils/db-helpers";
import { readDocumentListKeyset } from "@/app/documents/document-list-keyset";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

describeIfDb("document list keyset custom-field groups (ISS-13111)", () => {
  let organizationId: string;
  let field: string;
  const options: Record<string, string> = {};
  const lanes: Record<string, string | null> = {
    a1: "Alpha",
    a2: "Alpha",
    b1: "Beta",
    none: null,
  };
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    organizationId = await createTestOrganization();
    const created = await withDb((db) =>
      db.customField.create({
        data: {
          organizationId,
          name: "Lane",
          fieldType: CustomFieldType.Enum,
          entityTypes: [CustomFieldEntityType.Document],
          showInTable: true,
          isSortable: true,
          isSearchable: true,
          enumOptions: {
            create: [
              { name: "Alpha", sortOrder: 0 },
              { name: "Beta", sortOrder: 1 },
            ],
          },
        },
        select: { id: true, enumOptions: { select: { id: true, name: true } } },
      })
    );
    field = `${LIST_QUERY_CUSTOM_FIELD_PREFIX}${created.id}`;
    for (const option of created.enumOptions) {
      options[option.name] = option.id;
    }
    for (const [name, lane] of Object.entries(lanes)) {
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
      if (lane !== null) {
        await withDb((db) =>
          db.customFieldValue.create({
            data: {
              customFieldId: created.id,
              organizationId,
              entityType: CustomFieldEntityType.Document,
              entityId: artifact.id,
              enumValueId: options[lane],
              multiEnumValueIds: [],
              peopleValueIds: [],
            },
          })
        );
      }
    }
  });

  it("counts each option's documents in one header read", async () => {
    const read = await readDocumentListKeyset(
      {
        pageMode: ListPageMode.Keyset,
        limit: 25,
        view: ListPageView.Groups,
        groupBy: field,
        listQuery: { version: LIST_QUERY_EXPRESSION_VERSION },
      },
      { organizationId }
    );
    if (!(read.ok && "groups" in read.body)) {
      throw new Error(`groups refused: ${JSON.stringify(read)}`);
    }
    expect(
      new Map(read.body.groups.map((group) => [group.key, group.count]))
    ).toEqual(
      new Map([
        [options.Alpha, 2],
        [options.Beta, 1],
        [null, 1],
      ])
    );
  });

  it.each([
    ["Alpha", ["a1", "a2"]],
    ["Beta", ["b1"]],
    [null, ["none"]],
  ] as const)(
    "pages the %s group's rows by its key",
    async (lane, expected) => {
      const read = await readDocumentListKeyset(
        {
          pageMode: ListPageMode.Keyset,
          limit: 25,
          groupBy: field,
          groupKey:
            lane === null
              ? LIST_PAGE_EMPTY_GROUP_KEY
              : (options[lane] ?? LIST_PAGE_EMPTY_GROUP_KEY),
          listQuery: { version: LIST_QUERY_EXPRESSION_VERSION },
        },
        { organizationId }
      );
      if (!(read.ok && "items" in read.body)) {
        throw new Error(`page refused: ${JSON.stringify(read)}`);
      }
      expect(new Set(read.body.items.map((item) => item.id))).toEqual(
        new Set(expected.map((name) => ids[name]))
      );
    }
  );
});
