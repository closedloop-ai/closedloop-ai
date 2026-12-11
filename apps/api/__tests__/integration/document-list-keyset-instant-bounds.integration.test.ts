import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  CustomFieldEntityType,
  CustomFieldType,
} from "@repo/api/src/types/custom-field";
import { DocumentStatus, DocumentType } from "@repo/api/src/types/document";
import { DocumentListField } from "@repo/api/src/types/document-list-query-registry";
import {
  ListPageMode,
  ListPageRefusal,
} from "@repo/api/src/types/list-page-contract";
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
import {
  createTestOrganization,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import type { DocumentListScope } from "@/app/documents/document-list-definition";
import { readDocumentListKeyset } from "@/app/documents/document-list-keyset";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const LAST_PG_INSTANT_MS = Date.parse("9999-12-31T23:59:59.999Z");
const DATED = "2026-01-01";

describeIfDb("document list keyset instant bounds", () => {
  let scope: DocumentListScope;
  let datedId: string;
  let dateField: string;

  beforeAll(async () => {
    const organizationId = await createTestOrganization();
    const viewerUserId = (await createTestUser(organizationId)).id;
    scope = { organizationId, viewerUserId, recencyDays: 30 };
    const field = await withDb((db) =>
      db.customField.create({
        data: {
          organizationId,
          name: "Due",
          fieldType: CustomFieldType.Date,
          entityTypes: [CustomFieldEntityType.Document],
          showInTable: true,
          isSortable: true,
          isSearchable: true,
        },
        select: { id: true },
      })
    );
    dateField = `${LIST_QUERY_CUSTOM_FIELD_PREFIX}${field.id}`;
    const ids: string[] = [];
    for (const name of ["dated", "undated"]) {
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
      ids.push(artifact.id);
    }
    datedId = ids[0] ?? "";
    await withDb((db) =>
      db.customFieldValue.create({
        data: {
          customFieldId: field.id,
          organizationId,
          entityType: CustomFieldEntityType.Document,
          entityId: datedId,
          dateValue: new Date(DATED),
          multiEnumValueIds: [],
          peopleValueIds: [],
        },
      })
    );
  });

  function read(cursor?: string, filters?: ListFilterClause[]) {
    return readDocumentListKeyset(
      {
        pageMode: ListPageMode.Keyset,
        limit: 1,
        cursor,
        listQuery: {
          version: LIST_QUERY_EXPRESSION_VERSION,
          ...(filters ? { filters } : {}),
        },
      },
      scope
    );
  }

  it("refuses a cursor whose traversal instant is past 9999-12-31 as malformed", async () => {
    const first = await read();
    if (!(first.ok && "items" in first.body && first.body.nextCursor)) {
      throw new Error(`expected a next cursor: ${JSON.stringify(first)}`);
    }
    const issued: Record<string, unknown> = JSON.parse(
      Buffer.from(first.body.nextCursor, "base64url").toString("utf8")
    );
    const at = (t: number) =>
      read(Buffer.from(JSON.stringify({ ...issued, t })).toString("base64url"));
    expect(await at(LAST_PG_INSTANT_MS)).toMatchObject({ ok: true });
    expect(await at(LAST_PG_INSTANT_MS + 1)).toEqual({
      ok: false,
      refused: { code: ListPageRefusal.CursorMalformed, details: {} },
    });
  });

  it("matches a custom date filter value against the stored date", async () => {
    const result = await read(undefined, [
      {
        field: dateField,
        operator: ListFilterOperator.IsAnyOf,
        values: [DATED],
      },
    ]);
    expect(result).toMatchObject({
      ok: true,
      body: { items: [{ id: datedId }], total: 1 },
    });
  });

  it.each(["0000-01-01", "+012000-01-01", "Jan 1 2026", "2026-02-30"])(
    "refuses the custom date filter value %s as malformed",
    async (value) => {
      expect(
        await read(undefined, [
          {
            field: dateField,
            operator: ListFilterOperator.IsAnyOf,
            values: [value],
          },
        ])
      ).toEqual({
        ok: false,
        refused: {
          code: ListQueryRefusal.Malformed,
          details: { field: dateField },
        },
      });
    }
  );

  it("refuses a timestamp range bound the calendar does not have as malformed", async () => {
    const clause: ListFilterClause = {
      field: DocumentListField.Updated,
      operator: ListFilterOperator.IsBetween,
      min: "2026-02-30T00:00:00.000Z",
    };
    expect(await read(undefined, [clause])).toEqual({
      ok: false,
      refused: {
        code: ListQueryRefusal.Malformed,
        details: { field: clause.field, operator: clause.operator },
      },
    });
  });
});
