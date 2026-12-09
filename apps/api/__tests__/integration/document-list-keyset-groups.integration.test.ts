import { toDisplayedArtifactStatus } from "@repo/api/src/types/artifact-status-mapping";
import type { DocumentWithProject } from "@repo/api/src/types/document";
import { DocumentListField } from "@repo/api/src/types/document-list-query-registry";
import {
  LIST_PAGE_EMPTY_GROUP_KEY,
  ListPageMode,
  ListPageView,
} from "@repo/api/src/types/list-page-contract";
import { LIST_QUERY_EXPRESSION_VERSION } from "@repo/api/src/types/list-query-expression";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { beforeAll, describe, expect, it } from "vitest";
import {
  DIFFERENTIAL_SEED,
  seedCorpus,
  seededRandom,
  walkKeyset,
} from "@/__tests__/support/documents/document-list-differential.test-db";
import type {
  Corpus,
  LegacyCombination,
} from "@/__tests__/support/documents/document-list-differential.test-fixtures";
import { readDocumentListKeyset } from "@/app/documents/document-list-keyset";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const UNFILTERED: LegacyCombination = { options: {}, customField: {} };

const GROUPED_VALUE: Readonly<
  Record<string, (document: DocumentWithProject) => string | null>
> = {
  [DocumentListField.Owner]: (document) => document.assigneeId,
  [DocumentListField.Status]: (document) => document.status,
  [DocumentListField.StatusRoot]: (document) =>
    toDisplayedArtifactStatus(document.type, document.status).root,
};

describeIfDb("document list keyset groups", () => {
  let corpus: Corpus;
  let flat: DocumentWithProject[];

  beforeAll(async () => {
    corpus = await seedCorpus();
    flat = (
      await walkKeyset(corpus, UNFILTERED, seededRandom(DIFFERENTIAL_SEED))
    ).items;
  });

  it.each([
    DocumentListField.Owner,
    DocumentListField.Status,
    DocumentListField.StatusRoot,
  ])(
    "groupBy=%s: headers partition the total, and each groupKey walk is that group's flat rows",
    async (groupBy) => {
      const groupedValue = GROUPED_VALUE[groupBy];
      if (!groupedValue) {
        throw new Error(`no grouped value for ${groupBy}`);
      }
      const read = await readDocumentListKeyset(
        {
          pageMode: ListPageMode.Keyset,
          limit: 10,
          view: ListPageView.Groups,
          groupBy,
          listQuery: { version: LIST_QUERY_EXPRESSION_VERSION },
        },
        { organizationId: corpus.organizationId, viewerUserId: corpus.viewerId }
      );
      if (!(read.ok && "groups" in read.body)) {
        throw new Error(`groups refused: ${JSON.stringify(read)}`);
      }
      const { groups, total } = read.body;
      expect(total).toBe(flat.length);
      expect(groups.reduce((sum, group) => sum + group.count, 0)).toBe(total);
      expect(new Set(groups.map((group) => group.key))).toEqual(
        new Set(flat.map(groupedValue))
      );
      const random = seededRandom(DIFFERENTIAL_SEED + 1);
      for (const { key, count } of groups) {
        const walked = await walkKeyset(corpus, UNFILTERED, random, {
          groupBy,
          groupKey: key ?? LIST_PAGE_EMPTY_GROUP_KEY,
        });
        expect(walked.ids, `group ${key}`).toEqual(
          flat
            .filter((document) => groupedValue(document) === key)
            .map((document) => document.id)
        );
        expect(walked.ids).toHaveLength(count);
        expect(walked.total).toBe(count);
      }
    }
  );

  it("AC-35 groupBy=owner labels each owner's header with their name from the user row, a deactivated owner included", async () => {
    const ownerIds = [
      ...new Set(flat.flatMap((document) => document.assigneeId ?? [])),
    ];
    const [deactivatedId, emailOnlyId] = ownerIds;
    if (!(deactivatedId && emailOnlyId)) {
      throw new Error("the corpus needs two owners with rows");
    }
    const originals = await withDb((db) =>
      db.user.findMany({
        where: { id: { in: [deactivatedId, emailOnlyId] } },
        select: {
          id: true,
          active: true,
          email: true,
          firstName: true,
          lastName: true,
        },
      })
    );
    try {
      await withDb(async (db) => {
        await db.user.update({
          where: { id: deactivatedId },
          data: { active: false, firstName: "Dana", lastName: "Departed" },
          select: { id: true },
        });
        await db.user.update({
          where: { id: emailOnlyId },
          data: {
            email: "owner-only@example.test",
            firstName: null,
            lastName: null,
          },
          select: { id: true },
        });
      });
      const groups = await readOwnerHeaders(corpus);
      const header = (key: string | null) =>
        groups.find((group) => group.key === key);
      expect(header(deactivatedId)?.label).toBe("Dana Departed");
      expect(header(emailOnlyId)?.label).toBe("owner-only@example.test");
      const unowned = header(null);
      expect(unowned).toBeDefined();
      expect(unowned && Object.hasOwn(unowned, "label")).toBe(false);

      await withDb((db) =>
        db.user.update({
          where: { id: emailOnlyId },
          data: { email: "" },
          select: { id: true },
        })
      );
      const nameless = (await readOwnerHeaders(corpus)).find(
        (group) => group.key === emailOnlyId
      );
      expect(nameless).toBeDefined();
      expect(nameless && Object.hasOwn(nameless, "label")).toBe(false);
    } finally {
      await withDb((db) =>
        Promise.all(
          originals.map(({ id, ...data }) =>
            db.user.update({ where: { id }, data, select: { id: true } })
          )
        )
      );
    }
  });
});

async function readOwnerHeaders(corpus: {
  organizationId: string;
  viewerId: string;
}) {
  const read = await readDocumentListKeyset(
    {
      pageMode: ListPageMode.Keyset,
      limit: 10,
      view: ListPageView.Groups,
      groupBy: DocumentListField.Owner,
      listQuery: { version: LIST_QUERY_EXPRESSION_VERSION },
    },
    { organizationId: corpus.organizationId, viewerUserId: corpus.viewerId }
  );
  if (!(read.ok && "groups" in read.body)) {
    throw new Error(`groups refused: ${JSON.stringify(read)}`);
  }
  return read.body.groups;
}
