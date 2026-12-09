import { ArtifactType } from "@repo/api/src/types/artifact";
import { ARTIFACT_STATUS_ROOT } from "@repo/api/src/types/artifact-status";
import { artifactStatusKey } from "@repo/api/src/types/artifact-status-keys";
import { toDisplayedArtifactStatus } from "@repo/api/src/types/artifact-status-mapping";
import {
  DocumentStatus,
  DocumentType,
  IssueStatus,
} from "@repo/api/src/types/document";
import { DocumentListField } from "@repo/api/src/types/document-list-query-registry";
import {
  ListPageMode,
  ListPageView,
} from "@repo/api/src/types/list-page-contract";
import {
  LIST_QUERY_EXPRESSION_VERSION,
  ListFilterOperator,
  ListSortDirection,
} from "@repo/api/src/types/list-query-expression";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { beforeAll, describe, expect, it } from "vitest";
import { createTestOrganization } from "@/__tests__/utils/db-helpers";
import { readDocumentListKeyset } from "./document-list-keyset";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

type Seeded = { id: string; type: DocumentType; status: string };

const ROWS: readonly Omit<Seeded, "id">[] = [
  { type: DocumentType.Prd, status: DocumentStatus.Draft },
  { type: DocumentType.Doc, status: DocumentStatus.Approved },
  { type: DocumentType.Doc, status: DocumentStatus.Executed },
  { type: DocumentType.ImplementationPlan, status: DocumentStatus.InReview },
  { type: DocumentType.Feature, status: IssueStatus.Todo },
  { type: DocumentType.Feature, status: IssueStatus.Blocked },
  { type: DocumentType.Feature, status: IssueStatus.InReview },
  { type: DocumentType.Feature, status: DocumentStatus.Draft },
];

describeIfDb("document list status fields (ISS-13111)", () => {
  let organizationId: string;
  let seeded: Seeded[];

  beforeAll(async () => {
    organizationId = await createTestOrganization();
    seeded = [];
    for (const [index, row] of ROWS.entries()) {
      const created = await withDb((db) =>
        db.artifact.create({
          data: {
            organizationId,
            type: ArtifactType.Document,
            subtype: row.type,
            status: row.status,
            name: `Status row ${index}`,
            createdAt: new Date(Date.UTC(2026, 0, 1 + index)),
          },
          select: { id: true },
        })
      );
      seeded.push({ id: created.id, ...row });
    }
  });

  const rootOf = (row: Seeded) =>
    toDisplayedArtifactStatus(row.type, row.status).root;
  const keyOf = (row: Seeded) =>
    artifactStatusKey(toDisplayedArtifactStatus(row.type, row.status));

  it("groups by the root the browser folds each row to, unknown included", async () => {
    const read = await readDocumentListKeyset(
      {
        pageMode: ListPageMode.Keyset,
        limit: 25,
        view: ListPageView.Groups,
        groupBy: DocumentListField.StatusRoot,
        listQuery: { version: LIST_QUERY_EXPRESSION_VERSION },
      },
      { organizationId }
    );
    if (!(read.ok && "groups" in read.body)) {
      throw new Error(`groups refused: ${JSON.stringify(read)}`);
    }
    const expected = new Map<string, number>();
    for (const row of seeded) {
      expected.set(rootOf(row), (expected.get(rootOf(row)) ?? 0) + 1);
    }
    expect(
      new Map(read.body.groups.map((group) => [group.key, group.count]))
    ).toEqual(expected);
    expect(read.body.total).toBe(seeded.length);
  });

  it.each(
    ROWS.map((row) =>
      artifactStatusKey(toDisplayedArtifactStatus(row.type, row.status))
    )
  )(
    "filters by the status key %s exactly as the browser matches it",
    async (key) => {
      const read = await readDocumentListKeyset(
        {
          pageMode: ListPageMode.Keyset,
          limit: 25,
          listQuery: {
            version: LIST_QUERY_EXPRESSION_VERSION,
            filters: [
              {
                field: DocumentListField.StatusKey,
                operator: ListFilterOperator.IsAnyOf,
                values: [key],
              },
            ],
          },
        },
        { organizationId }
      );
      if (!(read.ok && "items" in read.body)) {
        throw new Error(`page refused: ${JSON.stringify(read)}`);
      }
      expect(new Set(read.body.items.map((item) => item.id))).toEqual(
        new Set(seeded.filter((row) => keyOf(row) === key).map((row) => row.id))
      );
    }
  );

  async function statusKeyRead(values: string[]) {
    const read = await readDocumentListKeyset(
      {
        pageMode: ListPageMode.Keyset,
        limit: 25,
        listQuery: {
          version: LIST_QUERY_EXPRESSION_VERSION,
          ...(values.length > 0
            ? {
                filters: [
                  {
                    field: DocumentListField.StatusKey,
                    operator: ListFilterOperator.IsAnyOf,
                    values,
                  },
                ],
              }
            : {}),
        },
      },
      { organizationId }
    );
    if (!(read.ok && "items" in read.body)) {
      throw new Error(`page refused: ${JSON.stringify(read)}`);
    }
    return read.body;
  }

  const isIssue = (row: Seeded) => row.type === DocumentType.Feature;
  const selectsUnder = (row: Seeded, key: string) =>
    keyOf(row) === key || (!isIssue(row) && rootOf(row) === key);

  it.each([
    ARTIFACT_STATUS_ROOT.Done,
    ARTIFACT_STATUS_ROOT.InProgress,
    ARTIFACT_STATUS_ROOT.InReview,
  ])(
    "selecting the Documents parent %s selects its details and no Issue detail",
    async (root) => {
      const body = await statusKeyRead([root]);
      expect(new Set(body.items.map((item) => item.id))).toEqual(
        new Set(
          seeded.filter((row) => selectsUnder(row, root)).map((row) => row.id)
        )
      );
    }
  );

  it("selects Approved and Executed under Done, and leaves the Blocked Issue out of In progress", async () => {
    const done = await statusKeyRead([ARTIFACT_STATUS_ROOT.Done]);
    expect(done.items).toHaveLength(2);
    const inProgress = await statusKeyRead([ARTIFACT_STATUS_ROOT.InProgress]);
    expect(new Set(inProgress.items.map((item) => item.id))).toEqual(
      new Set(
        seeded
          .filter((row) => row.status === DocumentStatus.Draft && !isIssue(row))
          .map((row) => row.id)
      )
    );
  });

  it("counts every status option as many rows as selecting it returns", async () => {
    const read = await readDocumentListKeyset(
      {
        pageMode: ListPageMode.Keyset,
        limit: 1,
        listQuery: { version: LIST_QUERY_EXPRESSION_VERSION },
      },
      { organizationId }
    );
    if (!(read.ok && "items" in read.body)) {
      throw new Error(`page refused: ${JSON.stringify(read)}`);
    }
    const options = read.body.facets?.[DocumentListField.StatusKey]?.options;
    expect(options?.length).toBeGreaterThan(0);
    for (const option of options ?? []) {
      if (option.value === null) {
        throw new Error("a status key is never empty");
      }
      const selected = await statusKeyRead([option.value]);
      expect([option.value, selected.items.length]).toEqual([
        option.value,
        option.count,
      ]);
    }
    expect(
      new Map(options?.map((option) => [option.value, option.count]))
    ).toEqual(
      new Map(
        [...new Set(seeded.flatMap((row) => [keyOf(row), rootOf(row)]))]
          .map((key): [string, number] => [
            key,
            seeded.filter((row) => selectsUnder(row, key)).length,
          ])
          .filter(([, count]) => count > 0)
      )
    );
  });

  it("sorts by the current version", async () => {
    const versions = [3, 1, 2];
    for (const [index, version] of versions.entries()) {
      const row = seeded[index];
      if (!row) {
        throw new Error("missing seeded row");
      }
      await withDb((db) =>
        db.documentDetail.upsert({
          where: { artifactId: row.id },
          create: {
            artifactId: row.id,
            latestVersion: version,
            repositorySnapshot: {},
          },
          update: { latestVersion: version },
        })
      );
    }
    const read = await readDocumentListKeyset(
      {
        pageMode: ListPageMode.Keyset,
        limit: 25,
        listQuery: {
          version: LIST_QUERY_EXPRESSION_VERSION,
          sorts: [
            {
              field: DocumentListField.CurrentVersion,
              direction: ListSortDirection.Asc,
            },
          ],
        },
      },
      { organizationId }
    );
    if (!(read.ok && "items" in read.body)) {
      throw new Error(`page refused: ${JSON.stringify(read)}`);
    }
    expect(read.body.items.slice(0, 3).map((item) => item.id)).toEqual([
      seeded[1]?.id,
      seeded[2]?.id,
      seeded[0]?.id,
    ]);
  });
});
