import { DocumentStatus, DocumentType } from "@repo/api/src/types/document";
import { DocumentListField } from "@repo/api/src/types/document-list-query-registry";
import { ListPageMode } from "@repo/api/src/types/list-page-contract";
import {
  LIST_QUERY_EXPRESSION_VERSION,
  ListSortDirection,
} from "@repo/api/src/types/list-query-expression";
import { ArtifactSubtype, ArtifactType, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import {
  createTestOrganization,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { readDocumentListKeyset } from "./document-list-keyset";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const PAGE_SIZE = 2;
const DAY_MS = 86_400_000;
const BASE = Date.UTC(2026, 0, 1);

type Seed = { project?: "alpha" | "beta"; tags?: ("alpha" | "Zeta")[] };

describeIfDb(
  "ISS-13707 AC-2 Issues Project and Tags sorts across keyset pages",
  () => {
    it.each([
      [ListSortDirection.Asc, [6, 3, 0, 7, 4, 1, 8, 5, 2]],
      [ListSortDirection.Desc, [7, 4, 1, 6, 3, 0, 8, 5, 2]],
    ])(
      "orders by Project %s with ties and no-project rows last",
      async (direction, expected) => {
        const corpus = await seedCorpus([
          { project: "alpha" },
          { project: "beta" },
          {},
          { project: "alpha" },
          { project: "beta" },
          {},
          { project: "alpha" },
          { project: "beta" },
          {},
        ]);
        const pages = await readAllPages(
          corpus.organizationId,
          DocumentListField.Project,
          direction
        );
        expect(pages.length).toBeGreaterThan(2);
        expect(pages.flat()).toEqual(
          expected.map((index) => corpus.names[index])
        );
      }
    );

    it.each([
      [ListSortDirection.Asc, [8, 4, 0, 9, 5, 1, 10, 6, 2, 11, 7, 3]],
      [ListSortDirection.Desc, [10, 6, 2, 9, 5, 1, 8, 4, 0, 11, 7, 3]],
    ])(
      "orders by Tags %s with ties and untagged rows last",
      async (direction, expected) => {
        const corpus = await seedCorpus([
          { tags: ["alpha"] },
          { tags: ["Zeta", "alpha"] },
          { tags: ["Zeta"] },
          {},
          { tags: ["alpha"] },
          { tags: ["alpha", "Zeta"] },
          { tags: ["Zeta"] },
          {},
          { tags: ["alpha"] },
          { tags: ["Zeta", "alpha"] },
          { tags: ["Zeta"] },
          {},
        ]);
        const pages = await readAllPages(
          corpus.organizationId,
          DocumentListField.Tags,
          direction
        );
        expect(pages.length).toBeGreaterThan(2);
        expect(pages.flat()).toEqual(
          expected.map((index) => corpus.names[index])
        );
      }
    );

    it.each([
      [ListSortDirection.Asc, [6, 3, 0, 7, 4, 1, 9, 8, 5, 2]],
      [ListSortDirection.Desc, [7, 4, 1, 6, 3, 0, 9, 8, 5, 2]],
    ])(
      "walks Tags %s by cursor through the corpus's whole order",
      async (direction, expected) => {
        const corpus = await seedCorpus([
          { tags: ["alpha"] },
          { tags: ["alpha", "Zeta"] },
          {},
          { tags: ["alpha"] },
          { tags: ["Zeta", "alpha"] },
          {},
          { tags: ["alpha"] },
          { tags: ["alpha", "Zeta"] },
          {},
          {},
        ]);
        const pages = await readAllPages(
          corpus.organizationId,
          DocumentListField.Tags,
          direction
        );
        expect(pages.length).toBeGreaterThan(2);
        expect(pages.flat()).toEqual(
          expected.map((index) => corpus.names[index])
        );
      }
    );

    it("parks untagged rows last in both directions", async () => {
      const corpus = await seedCorpus([
        { tags: ["Zeta"] },
        {},
        { tags: ["alpha"] },
      ]);
      for (const direction of Object.values(ListSortDirection)) {
        const pages = await readAllPages(
          corpus.organizationId,
          DocumentListField.Tags,
          direction
        );
        expect(pages.flat().at(-1)).toBe(corpus.names[1]);
      }
    });
  }
);

async function readAllPages(
  organizationId: string,
  field: string,
  direction: ListSortDirection
): Promise<string[][]> {
  const pages: string[][] = [];
  let cursor: string | undefined;
  for (;;) {
    const read = await readDocumentListKeyset(
      {
        pageMode: ListPageMode.Keyset,
        limit: PAGE_SIZE,
        listQuery: {
          version: LIST_QUERY_EXPRESSION_VERSION,
          sorts: [{ field, direction }],
        },
        ...(cursor === undefined ? {} : { cursor }),
      },
      { organizationId, types: [DocumentType.Feature] }
    );
    if (!(read.ok && "items" in read.body)) {
      throw new Error("the keyset read was refused");
    }
    pages.push(read.body.items.map((row) => row.title));
    if (!(read.body.hasMore && read.body.nextCursor)) {
      return pages;
    }
    cursor = read.body.nextCursor;
  }
}

async function seedCorpus(
  seeds: Seed[]
): Promise<{ organizationId: string; names: string[] }> {
  const organizationId = await createTestOrganization();
  const user = await createTestUser(organizationId);
  const projectIds = new Map<string, string>();
  const tagIds = new Map<string, string>();
  await withDb(async (db) => {
    for (const name of ["beta", "alpha"]) {
      const project = await db.project.create({
        data: { organizationId, createdById: user.id, name },
        select: { id: true },
      });
      projectIds.set(name, project.id);
    }
    for (const name of ["Zeta", "alpha"]) {
      const tag = await db.tag.create({
        data: { organizationId, createdById: user.id, name, color: "blue" },
        select: { id: true },
      });
      tagIds.set(name, tag.id);
    }
  });
  const names = seeds.map((_seed, index) => `issue-${index}`);
  for (const [index, seed] of seeds.entries()) {
    await withDb(async (db) => {
      const artifact = await db.artifact.create({
        data: {
          organizationId,
          type: ArtifactType.DOCUMENT,
          subtype: ArtifactSubtype.FEATURE,
          status: DocumentStatus.Draft,
          name: names[index],
          projectId: seed.project ? projectIds.get(seed.project) : undefined,
          createdAt: new Date(BASE + index * DAY_MS),
        },
        select: { id: true },
      });
      const links = (seed.tags ?? []).flatMap((tag) => {
        const tagId = tagIds.get(tag);
        return tagId === undefined ? [] : [{ tagId, artifactId: artifact.id }];
      });
      if (links.length > 0) {
        await db.tagArtifact.createMany({ data: links });
      }
    });
  }
  return { organizationId, names };
}
