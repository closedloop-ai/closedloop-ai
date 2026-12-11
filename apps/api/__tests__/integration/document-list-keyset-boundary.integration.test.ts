import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  DocumentStatus,
  DocumentType,
  type DocumentWithProject,
} from "@repo/api/src/types/document";
import { DocumentListField } from "@repo/api/src/types/document-list-query-registry";
import { DocumentStatusMutationOperation } from "@repo/api/src/types/document-status-mutation";
import {
  type ListFacetCounts,
  type ListPage,
  ListPageMode,
  ListPageRefusal,
} from "@repo/api/src/types/list-page-contract";
import {
  LIST_QUERY_EXPRESSION_PARAM,
  LIST_QUERY_EXPRESSION_VERSION,
  ListFilterOperator,
  type ListQueryExpression,
  ListSortDirection,
} from "@repo/api/src/types/list-query-expression";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import {
  createTestOrganization,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import type { DocumentListScope } from "@/app/documents/document-list-definition";
import { readDocumentListKeyset } from "@/app/documents/document-list-keyset";
import {
  DOCUMENT_LIST_PAGE_MODE_PARAM,
  respondDocumentListKeyset,
} from "@/app/documents/document-list-keyset-route";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const DAY_MS = 86_400_000;
const BASE = Date.parse("2026-03-01T00:00:00.000Z");
const UNSORTED: ListQueryExpression = {
  version: LIST_QUERY_EXPRESSION_VERSION,
};
const BY_TITLE: ListQueryExpression = {
  version: LIST_QUERY_EXPRESSION_VERSION,
  sorts: [{ field: DocumentListField.Title, direction: ListSortDirection.Asc }],
};
const MAX_PAGES = 50;
const viewerMayPlace = () => Promise.resolve(true);

type SeedRow = {
  name?: string;
  subtype?: DocumentType;
  status?: string;
  assigneeId?: string | null;
  createdAt?: Date;
};

describeIfDb("document list keyset boundaries", () => {
  it.each([
    ["the default order (row-value predicate)", UNSORTED],
    ["a title sort (OR-chain predicate)", BY_TITLE],
  ])(
    "serves rows tied on every key but the id once each across page boundaries, under %s",
    async (_, listQuery) => {
      const scope = await newScope();
      const tiedAt = new Date(BASE);
      const tied = await seed(
        scope,
        Array.from({ length: 7 }, () => ({ createdAt: tiedAt }))
      );
      const [newer] = await seed(scope, [
        { createdAt: new Date(BASE + DAY_MS) },
      ]);
      const [older] = await seed(scope, [
        { createdAt: new Date(BASE - DAY_MS) },
      ]);

      expect(await walk(scope, listQuery, 3)).toEqual([
        newer,
        ...[...tied].sort().reverse(),
        older,
      ]);
    }
  );

  it("serves each row once when sort keys change mid-walk without crossing the cursor", async () => {
    const scope = await newScope();
    const [a, b, c, d, e, f] = await seed(scope, titled("abcdef"));
    const first = await readPage(scope, { listQuery: BY_TITLE, limit: 2 });
    expect(first.items.map((item) => item.id)).toEqual([a, b]);

    await rename(b, "row 0");
    await rename(e, "row cc");

    expect(await walk(scope, BY_TITLE, 2, first.nextCursor)).toEqual([
      c,
      e,
      d,
      f,
    ]);
  });

  it("serves a row whose sort key crosses the cursor by its key at read time", async () => {
    const scope = await newScope();
    const [a, b, c, d, e, f] = await seed(scope, titled("abcdef"));
    const first = await readPage(scope, { listQuery: BY_TITLE, limit: 2 });
    expect(first.items.map((item) => item.id)).toEqual([a, b]);

    await rename(d, "row 0");
    await rename(a, "row z");

    expect(await walk(scope, BY_TITLE, 2, first.nextCursor)).toEqual([
      c,
      e,
      f,
      a,
    ]);
  });

  it("does not serve or repeat around a row inserted above the cursor", async () => {
    const scope = await newScope();
    const [n1, n2, n3, n4, n5, n6] = await seed(
      scope,
      [1, 2, 3, 4, 5, 6].map((day) => ({
        createdAt: new Date(BASE + day * DAY_MS),
      }))
    );
    const first = await readPage(scope, { listQuery: UNSORTED, limit: 2 });
    expect(first.items.map((item) => item.id)).toEqual([n6, n5]);
    expect(first.total).toBe(6);

    await seed(scope, [{ createdAt: new Date(BASE + 10 * DAY_MS) }]);
    const [below] = await seed(scope, [
      { createdAt: new Date(BASE + 2.5 * DAY_MS) },
    ]);

    expect(await walk(scope, UNSORTED, 2, first.nextCursor)).toEqual([
      n4,
      n3,
      below,
      n2,
      n1,
    ]);
  });

  it("returns a total equal to count(*) under the same predicate", async () => {
    const scope = await newScope({
      types: [DocumentType.Prd, DocumentType.Doc],
    });
    const other = await createTestUser(scope.organizationId);
    await seed(scope, [
      { status: DocumentStatus.Draft },
      { status: DocumentStatus.Draft, assigneeId: other.id },
      { status: DocumentStatus.InReview },
      { status: DocumentStatus.Draft, subtype: DocumentType.Doc },
      { status: DocumentStatus.Draft, subtype: DocumentType.Feature },
    ]);
    const foreign = await newScope();
    await seed(foreign, [{ status: DocumentStatus.Draft }]);
    const drafts: ListQueryExpression = {
      version: LIST_QUERY_EXPRESSION_VERSION,
      filters: [
        {
          field: DocumentListField.Status,
          operator: ListFilterOperator.IsAnyOf,
          values: [DocumentStatus.Draft],
        },
      ],
    };

    const first = await readPage(scope, { listQuery: drafts, limit: 2 });
    const counted = await withDb((db) =>
      db.artifact.count({
        where: {
          organizationId: scope.organizationId,
          type: ArtifactType.Document,
          subtype: { in: [DocumentType.Prd, DocumentType.Doc] },
          status: DocumentStatus.Draft,
        },
      })
    );

    expect(counted).toBe(3);
    expect(first.total).toBe(counted);
    expect(await walk(scope, drafts, 2)).toHaveLength(counted);
  });

  it("recounts the other facets when a filter is applied, and not its own", async () => {
    const scope = await newScope();
    const viewer = scope.viewerUserId ?? "";
    const other = (await createTestUser(scope.organizationId)).id;
    await seed(scope, [
      { status: DocumentStatus.Draft, assigneeId: viewer },
      { status: DocumentStatus.Draft, assigneeId: viewer },
      { status: DocumentStatus.InReview, assigneeId: viewer },
      { status: DocumentStatus.Draft, assigneeId: other },
      { status: DocumentStatus.Approved, assigneeId: other },
      { status: DocumentStatus.Approved, assigneeId: other },
      { status: DocumentStatus.InReview, assigneeId: null },
    ]);
    const owners = {
      [viewer]: 3,
      [other]: 3,
      [NO_VALUE]: 1,
    };

    const unfiltered = await readPage(scope, {
      listQuery: UNSORTED,
      limit: 1,
    });
    expect(counts(unfiltered.facets, DocumentListField.Status)).toEqual({
      [DocumentStatus.Draft]: 3,
      [DocumentStatus.InReview]: 2,
      [DocumentStatus.Approved]: 2,
    });
    expect(counts(unfiltered.facets, DocumentListField.Owner)).toEqual(owners);

    const mine = await readPage(scope, {
      listQuery: {
        version: LIST_QUERY_EXPRESSION_VERSION,
        filters: [
          {
            field: DocumentListField.Owner,
            operator: ListFilterOperator.IsAnyOf,
            values: [viewer],
          },
        ],
      },
      limit: 1,
    });
    expect(counts(mine.facets, DocumentListField.Status)).toEqual({
      [DocumentStatus.Draft]: 2,
      [DocumentStatus.InReview]: 1,
    });
    expect(counts(mine.facets, DocumentListField.Owner)).toEqual(owners);
    expect(mine.total).toBe(3);
  });

  it.each([
    ["scope", { type: DocumentType.Prd }],
    [
      "filters",
      {
        [LIST_QUERY_EXPRESSION_PARAM]: JSON.stringify({
          version: LIST_QUERY_EXPRESSION_VERSION,
          filters: [
            {
              field: DocumentListField.Status,
              operator: ListFilterOperator.IsAnyOf,
              values: [DocumentStatus.Draft],
            },
          ],
        }),
      },
    ],
    ["sorts", { [LIST_QUERY_EXPRESSION_PARAM]: JSON.stringify(BY_TITLE) }],
    ["search", { search: "row" }],
  ])(
    "answers a cursor replayed under different %s with a 400 and its wire code",
    async (_, change) => {
      const scope = await newScope();
      await seed(scope, titled("abc"));
      const user = {
        id: scope.viewerUserId ?? "",
        organizationId: scope.organizationId,
      };
      const base = {
        [DOCUMENT_LIST_PAGE_MODE_PARAM]: ListPageMode.Keyset,
        limit: "1",
        [LIST_QUERY_EXPRESSION_PARAM]: JSON.stringify(UNSORTED),
      };
      const first = await respondDocumentListKeyset(
        user,
        new URLSearchParams(base),
        WRITE_PERMISSIONS,
        viewerMayPlace
      );
      const cursor = (await first.json()).data.nextCursor;
      expect(typeof cursor).toBe("string");

      const same = await respondDocumentListKeyset(
        user,
        new URLSearchParams({ ...base, cursor }),
        WRITE_PERMISSIONS,
        viewerMayPlace
      );
      expect(same.status).toBe(200);

      const replayed = await respondDocumentListKeyset(
        user,
        new URLSearchParams({ ...base, ...change, cursor }),
        WRITE_PERMISSIONS,
        viewerMayPlace
      );
      expect(replayed.status).toBe(400);
      expect(await replayed.json()).toMatchObject({
        code: ListPageRefusal.CursorQueryMismatch,
      });
    }
  );
});

const NO_VALUE = "<none>";

async function newScope(
  extra: Partial<DocumentListScope> = {}
): Promise<DocumentListScope> {
  const organizationId = await createTestOrganization();
  const viewer = await createTestUser(organizationId);
  return { organizationId, viewerUserId: viewer.id, ...extra };
}

async function seed(
  scope: DocumentListScope,
  rows: readonly SeedRow[]
): Promise<string[]> {
  const ids: string[] = [];
  for (const row of rows) {
    const artifact = await withDb((db) =>
      db.artifact.create({
        data: {
          organizationId: scope.organizationId,
          type: ArtifactType.Document,
          subtype: row.subtype ?? DocumentType.Prd,
          name: row.name ?? "boundary",
          status: row.status ?? DocumentStatus.Draft,
          assigneeId: row.assigneeId ?? null,
          ...(row.createdAt ? { createdAt: row.createdAt } : {}),
        },
        select: { id: true },
      })
    );
    ids.push(artifact.id);
  }
  return ids;
}

function titled(letters: string): SeedRow[] {
  return [...letters].map((letter) => ({ name: `row ${letter}` }));
}

async function rename(id: string, name: string): Promise<void> {
  await withDb((db) =>
    db.artifact.updateMany({ where: { id }, data: { name } })
  );
}

async function readPage(
  scope: DocumentListScope,
  query: { listQuery: ListQueryExpression; limit: number; cursor?: string }
): Promise<ListPage<DocumentWithProject>> {
  const read = await readDocumentListKeyset(
    { pageMode: ListPageMode.Keyset, ...query },
    scope
  );
  if (!(read.ok && "items" in read.body)) {
    throw new Error(`keyset refused: ${JSON.stringify(read)}`);
  }
  return read.body;
}

async function walk(
  scope: DocumentListScope,
  listQuery: ListQueryExpression,
  limit: number,
  from?: string
): Promise<string[]> {
  const ids: string[] = [];
  let cursor = from;
  for (let page = 0; page < MAX_PAGES; page++) {
    const body = await readPage(scope, { listQuery, limit, cursor });
    ids.push(...body.items.map((item) => item.id));
    cursor = body.nextCursor;
    if (cursor === undefined) {
      return ids;
    }
  }
  throw new Error("keyset walk did not terminate");
}

function counts(
  facets: ListFacetCounts | undefined,
  field: string
): Record<string, number> {
  const options = facets?.[field]?.options ?? [];
  return Object.fromEntries(
    options.map((option) => [option.value ?? NO_VALUE, option.count])
  );
}

const WRITE_PERMISSIONS = {
  [DocumentStatusMutationOperation.Single]: true,
  [DocumentStatusMutationOperation.Bulk]: true,
};
