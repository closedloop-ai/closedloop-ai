import { toDisplayedArtifactStatus } from "@repo/api/src/types/artifact-status-mapping";
import { ARTIFACT_STATUS_ROOT_RANK } from "@repo/api/src/types/artifact-status-rank";
import {
  DocumentStatus,
  type DocumentWithProject,
} from "@repo/api/src/types/document";
import { DocumentListField } from "@repo/api/src/types/document-list-query-registry";
import {
  LIST_PAGE_EMPTY_GROUP_KEY,
  type ListGroupHeader,
  ListPageMode,
  ListPageRefusal,
  ListPageView,
} from "@repo/api/src/types/list-page-contract";
import { LIST_QUERY_EXPRESSION_VERSION } from "@repo/api/src/types/list-query-expression";
import { LIST_QUERY_CUSTOM_FIELD_PREFIX } from "@repo/api/src/types/list-query-fields";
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

type GroupedValue = (document: DocumentWithProject) => string | null;

describeIfDb("document list keyset secondary groups (ISS-13111)", () => {
  let corpus: Corpus;
  let flatRows: DocumentWithProject[];
  let enumField: string;
  let groupedValues: Record<string, GroupedValue>;

  beforeAll(async () => {
    corpus = await seedCorpus();
    enumField = `${LIST_QUERY_CUSTOM_FIELD_PREFIX}${corpus.enumFieldId}`;
    flatRows = (
      await walkKeyset(corpus, UNFILTERED, seededRandom(DIFFERENTIAL_SEED))
    ).items;
    groupedValues = {
      [DocumentListField.Owner]: (document) => document.assigneeId,
      [DocumentListField.Status]: (document) => document.status,
      [DocumentListField.StatusRoot]: (document) =>
        toDisplayedArtifactStatus(document.type, document.status).root,
      [enumField]: (document) =>
        document.customFields?.find(
          (value) => value.customFieldId === corpus.enumFieldId
        )?.enumValue?.id ?? null,
    };
  });

  async function headers(groupBy: string, secondaryGroupBy?: string) {
    const read = await readDocumentListKeyset(
      {
        pageMode: ListPageMode.Keyset,
        limit: 10,
        view: ListPageView.Groups,
        groupBy,
        ...(secondaryGroupBy === undefined ? {} : { secondaryGroupBy }),
        listQuery: { version: LIST_QUERY_EXPRESSION_VERSION },
      },
      { organizationId: corpus.organizationId, viewerUserId: corpus.viewerId }
    );
    if (!(read.ok && "groups" in read.body)) {
      throw new Error(`groups refused: ${JSON.stringify(read)}`);
    }
    return read.body;
  }

  function value(field: string): GroupedValue {
    const read = groupedValues[field];
    if (!read) {
      throw new Error(`no grouped value for ${field}`);
    }
    return read;
  }

  function cellKey(key: string | null, subkey: string | null) {
    return JSON.stringify([key, subkey]);
  }

  function oracleCells(groupBy: string, secondaryGroupBy: string) {
    const counts = new Map<string, number>();
    for (const document of flatRows) {
      const cell = cellKey(
        value(groupBy)(document),
        value(secondaryGroupBy)(document)
      );
      counts.set(cell, (counts.get(cell) ?? 0) + 1);
    }
    return counts;
  }

  function servedCells(groups: readonly ListGroupHeader[]) {
    return new Map(
      groups.flatMap((group) =>
        (group.subgroups ?? []).map((subgroup) => [
          cellKey(group.key, subgroup.key),
          subgroup.count,
        ])
      )
    );
  }

  const PAIRS = [
    [DocumentListField.Status, DocumentListField.Owner],
    [DocumentListField.Owner, DocumentListField.Status],
    [DocumentListField.StatusRoot, DocumentListField.Owner],
    [DocumentListField.Owner, DocumentListField.StatusRoot],
  ] as const;

  it.each(PAIRS)(
    "%s then %s: cells partition the total, in the single-level order",
    async (groupBy, secondaryGroupBy) => {
      const nested = await headers(groupBy, secondaryGroupBy);
      const single = await headers(groupBy);
      expect(nested.total).toBe(flatRows.length);
      expect(nested.groups.reduce((sum, group) => sum + group.count, 0)).toBe(
        nested.total
      );
      for (const group of nested.groups) {
        expect(
          (group.subgroups ?? []).reduce((sum, cell) => sum + cell.count, 0)
        ).toBe(group.count);
      }
      expect(servedCells(nested.groups)).toEqual(
        oracleCells(groupBy, secondaryGroupBy)
      );
      expect(nested.groups.map((group) => [group.key, group.count])).toEqual(
        single.groups.map((group) => [group.key, group.count])
      );
    }
  );

  it("walks each cell one row at a time to exactly its flat rows", async () => {
    const groupBy = DocumentListField.Status;
    const secondaryGroupBy = DocumentListField.Owner;
    const { groups } = await headers(groupBy, secondaryGroupBy);
    const random = seededRandom(DIFFERENTIAL_SEED + 2);
    for (const group of groups) {
      for (const cell of group.subgroups ?? []) {
        const walked = await walkKeyset(
          corpus,
          UNFILTERED,
          random,
          {
            groupBy,
            groupKey: group.key ?? LIST_PAGE_EMPTY_GROUP_KEY,
            secondaryGroupBy,
            secondaryGroupKey: cell.key ?? LIST_PAGE_EMPTY_GROUP_KEY,
          },
          1
        );
        const expected = flatRows
          .filter(
            (document) =>
              value(groupBy)(document) === group.key &&
              value(secondaryGroupBy)(document) === cell.key
          )
          .map((document) => document.id);
        expect(walked.ids, cellKey(group.key, cell.key)).toEqual(expected);
        expect(new Set(walked.ids).size).toBe(cell.count);
        expect(walked.total).toBe(cell.count);
      }
    }
  });

  it("serves a custom field as the secondary level, (null, null) cell included", async () => {
    const nested = await headers(DocumentListField.Owner, enumField);
    const oracle = oracleCells(DocumentListField.Owner, enumField);
    expect(oracle.has(cellKey(null, null))).toBe(true);
    expect(servedCells(nested.groups)).toEqual(oracle);
    const walked = await walkKeyset(
      corpus,
      UNFILTERED,
      seededRandom(DIFFERENTIAL_SEED + 3),
      {
        groupBy: DocumentListField.Owner,
        groupKey: LIST_PAGE_EMPTY_GROUP_KEY,
        secondaryGroupBy: enumField,
        secondaryGroupKey: LIST_PAGE_EMPTY_GROUP_KEY,
      },
      1
    );
    expect(walked.ids).toHaveLength(oracle.get(cellKey(null, null)) ?? -1);
  });

  it("serves a custom field as the primary level", async () => {
    const nested = await headers(enumField, DocumentListField.Owner);
    expect(servedCells(nested.groups)).toEqual(
      oracleCells(enumField, DocumentListField.Owner)
    );
  });

  it("orders status-root cells in workflow order under each owner", async () => {
    const { groups } = await headers(
      DocumentListField.Owner,
      DocumentListField.StatusRoot
    );
    for (const group of groups) {
      const rankOf: Readonly<Record<string, number>> =
        ARTIFACT_STATUS_ROOT_RANK;
      const ranks = (group.subgroups ?? []).map((cell) =>
        cell.key === null
          ? Number.POSITIVE_INFINITY
          : (rankOf[cell.key] ?? Number.NaN)
      );
      expect(ranks).toEqual([...ranks].sort((left, right) => left - right));
    }
  });

  it("refuses a cursor from one cell in its sibling cell", async () => {
    const { groups } = await headers(
      DocumentListField.Status,
      DocumentListField.Owner
    );
    const parent = groups.find(
      (group) =>
        (group.subgroups ?? []).length >= 2 &&
        (group.subgroups ?? []).some((cell) => cell.count >= 2)
    );
    const siblings = parent?.subgroups ?? [];
    const first = siblings.find((cell) => cell.count >= 2);
    const second = siblings.find((cell) => cell !== first);
    if (!(parent && first && second)) {
      throw new Error(
        "the corpus has no status with a paged owner cell and sibling"
      );
    }
    const page = async (subkey: string | null, cursor?: string) =>
      await readDocumentListKeyset(
        {
          pageMode: ListPageMode.Keyset,
          limit: 1,
          groupBy: DocumentListField.Status,
          groupKey: parent.key ?? LIST_PAGE_EMPTY_GROUP_KEY,
          secondaryGroupBy: DocumentListField.Owner,
          secondaryGroupKey: subkey ?? LIST_PAGE_EMPTY_GROUP_KEY,
          cursor,
          listQuery: { version: LIST_QUERY_EXPRESSION_VERSION },
        },
        {
          organizationId: corpus.organizationId,
          viewerUserId: corpus.viewerId,
        }
      );
    const opened = await page(first.key);
    const cursor =
      opened.ok && "items" in opened.body ? opened.body.nextCursor : undefined;
    expect(cursor ?? "").not.toBe("");
    const replayed = await page(second.key, cursor);
    expect(replayed.ok ? undefined : replayed.refused.code).toBe(
      ListPageRefusal.CursorQueryMismatch
    );
  });

  it("drops a row that leaves its cell mid-walk, with no duplicate or skip", async () => {
    const groupBy = DocumentListField.Status;
    const secondaryGroupBy = DocumentListField.Owner;
    const { groups } = await headers(groupBy, secondaryGroupBy);
    const parent = groups.find((group) =>
      (group.subgroups ?? []).some((cell) => cell.count >= 3)
    );
    const cell = parent?.subgroups?.find((candidate) => candidate.count >= 3);
    if (!(parent && cell)) {
      throw new Error("the corpus has no cell of three rows");
    }
    const cellRows = flatRows
      .filter(
        (document) =>
          value(groupBy)(document) === parent.key &&
          value(secondaryGroupBy)(document) === cell.key
      )
      .map((document) => document.id);
    const moved = cellRows[1] ?? "";
    const request = (cursor?: string) =>
      readDocumentListKeyset(
        {
          pageMode: ListPageMode.Keyset,
          limit: 1,
          groupBy,
          groupKey: parent.key ?? LIST_PAGE_EMPTY_GROUP_KEY,
          secondaryGroupBy,
          secondaryGroupKey: cell.key ?? LIST_PAGE_EMPTY_GROUP_KEY,
          cursor,
          listQuery: { version: LIST_QUERY_EXPRESSION_VERSION },
        },
        {
          organizationId: corpus.organizationId,
          viewerUserId: corpus.viewerId,
        }
      );
    const elsewhere =
      parent.key === DocumentStatus.Obsolete
        ? DocumentStatus.Draft
        : DocumentStatus.Obsolete;
    const ids: string[] = [];
    let cursor: string | undefined;
    try {
      for (let page = 0; page <= cellRows.length; page++) {
        const read = await request(cursor);
        if (!(read.ok && "items" in read.body)) {
          throw new Error(`page refused: ${JSON.stringify(read)}`);
        }
        ids.push(...read.body.items.map((item) => item.id));
        if (page === 0) {
          await withDb((db) =>
            db.artifact.update({
              where: { id: moved },
              data: { status: elsewhere },
            })
          );
        }
        cursor = read.body.nextCursor;
        if (cursor === undefined) {
          break;
        }
      }
      expect(ids).toEqual(cellRows.filter((id) => id !== moved));
      const repaired = await headers(groupBy, secondaryGroupBy);
      expect(
        servedCells(repaired.groups).get(cellKey(parent.key, cell.key))
      ).toBe(cell.count - 1);
    } finally {
      await withDb((db) =>
        db.artifact.update({
          where: { id: moved },
          data: { status: parent.key ?? DocumentStatus.Draft },
        })
      );
    }
  });
});
