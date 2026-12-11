import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  CustomFieldEntityType,
  CustomFieldType,
} from "@repo/api/src/types/custom-field";
import { DocumentStatus, DocumentType } from "@repo/api/src/types/document";
import { DocumentListField } from "@repo/api/src/types/document-list-query-registry";
import {
  LIST_PAGE_CURSOR_MAX_LENGTH,
  ListPageMode,
  ListPageRefusal,
} from "@repo/api/src/types/list-page-contract";
import {
  LIST_QUERY_EXPRESSION_VERSION,
  ListFilterOperator,
  type ListQueryExpression,
  ListSortDirection,
} from "@repo/api/src/types/list-query-expression";
import { LIST_QUERY_CUSTOM_FIELD_PREFIX } from "@repo/api/src/types/list-query-fields";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { beforeAll, describe, expect, it } from "vitest";
import {
  createTestOrganization,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { MAX_TEXT_VALUE_LENGTH } from "@/app/custom-fields/utils";
import { readDocumentListKeyset } from "@/app/documents/document-list-keyset";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const PREFIX = "界".repeat(MAX_TEXT_VALUE_LENGTH - 1);
const SUFFIXES = ["c", "a", "b"];

describeIfDb("document list keyset over max-length TEXT sort values", () => {
  let organizationId: string;
  let viewerUserId: string;
  let listQuery: ListQueryExpression;
  const idsBySuffix = new Map<string, string>();

  beforeAll(async () => {
    organizationId = await createTestOrganization();
    viewerUserId = (await createTestUser(organizationId)).id;
    const field = await withDb((db) =>
      db.customField.create({
        data: {
          organizationId,
          name: "Notes",
          fieldType: CustomFieldType.Text,
          entityTypes: [CustomFieldEntityType.Document],
          showInTable: true,
          isSortable: true,
          isSearchable: true,
        },
        select: { id: true },
      })
    );
    for (const suffix of SUFFIXES) {
      const artifact = await withDb((db) =>
        db.artifact.create({
          data: {
            organizationId,
            type: ArtifactType.Document,
            subtype: DocumentType.Prd,
            name: `notes ${suffix}`,
            status: DocumentStatus.Draft,
          },
          select: { id: true },
        })
      );
      idsBySuffix.set(suffix, artifact.id);
      await setNotes(field.id, artifact.id, `${PREFIX}${suffix}`);
    }
    listQuery = {
      version: LIST_QUERY_EXPRESSION_VERSION,
      sorts: [
        {
          field: `${LIST_QUERY_CUSTOM_FIELD_PREFIX}${field.id}`,
          direction: ListSortDirection.Asc,
        },
      ],
    };

    async function setNotes(
      customFieldId: string,
      entityId: string,
      textValue: string
    ) {
      await withDb((db) =>
        db.customFieldValue.create({
          data: {
            customFieldId,
            organizationId,
            entityType: CustomFieldEntityType.Document,
            entityId,
            textValue,
            displayValue: textValue,
            multiEnumValueIds: [],
            peopleValueIds: [],
          },
        })
      );
    }
  });

  function read(cursor?: string, query: ListQueryExpression = listQuery) {
    return readDocumentListKeyset(
      { pageMode: ListPageMode.Keyset, limit: 1, listQuery: query, cursor },
      { organizationId, viewerUserId }
    );
  }

  async function walkIds(query: ListQueryExpression, from?: string) {
    const ids: string[] = [];
    let cursor = from;
    do {
      const result = await read(cursor, query);
      if (!(result.ok && "items" in result.body)) {
        throw new Error(`keyset refused: ${JSON.stringify(result)}`);
      }
      ids.push(...result.body.items.map((item) => item.id));
      cursor = result.body.nextCursor;
    } while (cursor !== undefined && ids.length <= SUFFIXES.length);
    return ids;
  }

  it("walks every row once, in value order, on cursors the route reads", async () => {
    const ids: string[] = [];
    const cursors: string[] = [];
    let cursor: string | undefined;
    do {
      const result = await read(cursor);
      if (!(result.ok && "items" in result.body)) {
        throw new Error(`keyset refused: ${JSON.stringify(result)}`);
      }
      ids.push(...result.body.items.map((item) => item.id));
      cursor = result.body.nextCursor;
      if (cursor !== undefined) {
        cursors.push(cursor);
      }
    } while (cursor !== undefined && ids.length <= SUFFIXES.length);
    expect(ids).toEqual(
      ["a", "b", "c"].map((suffix) => idsBySuffix.get(suffix))
    );
    expect(cursors).toHaveLength(2);
    for (const issued of cursors) {
      expect(issued.length).toBeLessThanOrEqual(LIST_PAGE_CURSOR_MAX_LENGTH);
    }
  });

  it("refuses the cursor once its anchor row's value changes", async () => {
    const first = await read();
    if (!(first.ok && "items" in first.body && first.body.nextCursor)) {
      throw new Error(`expected a next cursor: ${JSON.stringify(first)}`);
    }
    const anchorId = idsBySuffix.get("a");
    await withDb((db) =>
      db.customFieldValue.updateMany({
        where: { organizationId, entityId: anchorId },
        data: { textValue: `${PREFIX}d` },
      })
    );
    expect(await read(first.body.nextCursor)).toEqual({
      ok: false,
      refused: { code: ListPageRefusal.CursorAnchorChanged, details: {} },
    });
  });

  it("resumes a filtered walk whose anchor row has left the filter", async () => {
    const drafts: ListQueryExpression = {
      ...listQuery,
      filters: [
        {
          field: DocumentListField.Status,
          operator: ListFilterOperator.IsAnyOf,
          values: [DocumentStatus.Draft],
        },
      ],
    };
    const expected = await walkIds(drafts);
    const first = await read(undefined, drafts);
    if (!(first.ok && "items" in first.body && first.body.nextCursor)) {
      throw new Error(`expected a next cursor: ${JSON.stringify(first)}`);
    }
    const anchorId = first.body.items[0]?.id ?? "";
    await withDb((db) =>
      db.artifact.update({
        where: { id: anchorId },
        data: { status: DocumentStatus.InReview },
      })
    );
    expect([
      anchorId,
      ...(await walkIds(drafts, first.body.nextCursor)),
    ]).toEqual(expected);
    expect(expected).toHaveLength(SUFFIXES.length);
  });
});
