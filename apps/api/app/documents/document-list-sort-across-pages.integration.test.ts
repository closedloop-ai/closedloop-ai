import { ArtifactSectionOrdering } from "@repo/api/src/types/artifact-group-by-mode";
import {
  AssignedTreeSortDirection,
  AssignedTreeSortKey,
} from "@repo/api/src/types/assigned-tree-sort";
import { Priority } from "@repo/api/src/types/common";
import { DocumentStatus } from "@repo/api/src/types/document";
import { ArtifactSubtype, ArtifactType, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import {
  createTestOrganization,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { documentListRead } from "./document-list-read";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const PAGE_SIZE = 3;
const DAY_MS = 86_400_000;
const BASE = Date.UTC(2026, 0, 1);

type Seed = {
  assignee?: "amy" | "bob" | "cal" | "zoe";
  name?: string;
  priority?: Priority;
  slug?: string;
  status?: string;
  subtype?: ArtifactSubtype;
  updatedDay?: number;
};

type SortCase = {
  ascending: number[];
  descending: number[];
  orderings?: ArtifactSectionOrdering[];
  seeds: Seed[];
};

const ASSIGNEES = {
  amy: { firstName: "Amy", lastName: "Adams" },
  bob: { firstName: "Bob", lastName: "Brown" },
  cal: { firstName: "Cal", lastName: "Clark" },
  zoe: { firstName: "Zoe", lastName: "Zimmer" },
} as const;

const CASES: Record<AssignedTreeSortKey, SortCase> = {
  [AssignedTreeSortKey.Title]: {
    seeds: [
      { name: "delta" },
      { name: "alpha" },
      { name: "echo" },
      { name: "charlie" },
      { name: "bravo" },
      { name: "foxtrot" },
      { name: "golf" },
      { name: "hotel" },
    ],
    ascending: [1, 4, 3, 0, 2, 5, 6, 7],
    descending: [7, 6, 5, 2, 0, 3, 4, 1],
  },
  [AssignedTreeSortKey.Type]: {
    seeds: [
      { subtype: ArtifactSubtype.PRD },
      { subtype: ArtifactSubtype.DOC },
      { subtype: ArtifactSubtype.FEATURE },
      { subtype: ArtifactSubtype.IMPLEMENTATION_PLAN },
      { subtype: ArtifactSubtype.PRD },
      { subtype: ArtifactSubtype.DOC },
      { subtype: ArtifactSubtype.FEATURE },
      { subtype: ArtifactSubtype.PRD },
    ],
    ascending: [5, 1, 6, 2, 3, 7, 4, 0],
    descending: [7, 4, 0, 3, 6, 2, 5, 1],
  },
  [AssignedTreeSortKey.Updated]: {
    seeds: [
      { updatedDay: 20 },
      { updatedDay: 40 },
      { updatedDay: 70 },
      { updatedDay: 10 },
      { updatedDay: 60 },
      { updatedDay: 80 },
      { updatedDay: 30 },
      { updatedDay: 50 },
    ],
    ascending: [3, 0, 6, 1, 7, 4, 2, 5],
    descending: [5, 2, 4, 7, 1, 6, 0, 3],
  },
  [AssignedTreeSortKey.Assignee]: {
    seeds: [
      { assignee: "zoe" },
      { assignee: "amy" },
      {},
      { assignee: "bob" },
      { assignee: "amy" },
      { assignee: "cal" },
      {},
      { assignee: "bob" },
    ],
    ascending: [4, 1, 7, 3, 5, 0, 6, 2],
    descending: [0, 5, 7, 3, 4, 1, 6, 2],
  },
  [AssignedTreeSortKey.Slug]: {
    seeds: [
      { slug: "ISS-3" },
      { slug: "ISS-10" },
      { slug: "ISS-1" },
      { slug: "" },
      { slug: "ISS-2" },
      { slug: "ISS-20" },
      {},
      { slug: "ISS-9" },
    ],
    ascending: [2, 4, 0, 7, 1, 5, 6, 3],
    descending: [5, 1, 7, 0, 4, 2, 6, 3],
  },
  [AssignedTreeSortKey.Status]: {
    seeds: [
      { status: DocumentStatus.Approved },
      { status: DocumentStatus.Draft },
      { status: DocumentStatus.InReview },
      { status: DocumentStatus.Obsolete },
      { status: DocumentStatus.Draft },
      { status: DocumentStatus.Executed },
      { status: DocumentStatus.InReview },
      { status: DocumentStatus.ChangesRequested },
    ],
    ascending: [3, 0, 5, 4, 1, 6, 2, 7],
    descending: [7, 6, 2, 4, 1, 5, 0, 3],
    orderings: Object.values(ArtifactSectionOrdering),
  },
  [AssignedTreeSortKey.Priority]: {
    seeds: [
      { priority: Priority.Low },
      { priority: Priority.Urgent },
      {},
      { priority: Priority.High },
      { priority: Priority.Medium },
      { priority: Priority.Urgent },
      {},
      { priority: Priority.Low },
    ],
    ascending: [5, 1, 3, 4, 7, 0, 6, 2],
    descending: [7, 0, 4, 3, 5, 1, 6, 2],
  },
};

describeIfDb("document list sort across pages", () => {
  for (const key of Object.values(AssignedTreeSortKey)) {
    const sortCase = CASES[key];
    const orderings = sortCase.orderings ?? [undefined];
    for (const ordering of orderings) {
      for (const direction of Object.values(AssignedTreeSortDirection)) {
        it(`[ISS-13167] orders by ${key}${ordering ? ` (${ordering})` : ""} ${direction} across pages`, async () => {
          const { organizationId, names } = await seedCorpus(sortCase.seeds);

          const pages = await readAllPages(
            organizationId,
            key,
            direction,
            ordering
          );

          const expected =
            direction === AssignedTreeSortDirection.Asc
              ? sortCase.ascending
              : sortCase.descending;
          expect(pages.length).toBeGreaterThan(2);
          expect(pages.flat()).toEqual(expected.map((index) => names[index]));
        });
      }
    }
  }
});

async function readAllPages(
  organizationId: string,
  key: AssignedTreeSortKey,
  direction: AssignedTreeSortDirection,
  sectionOrdering: ArtifactSectionOrdering | undefined
): Promise<string[][]> {
  const pages: string[][] = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const rows = await documentListRead.findAllDocuments({
      organizationId,
      limit: PAGE_SIZE,
      offset,
      sectionOrdering,
      sort: { key, direction },
    });
    if (rows.length === 0) {
      return pages;
    }
    pages.push(rows.map((row) => row.title));
  }
}

async function seedCorpus(
  seeds: Seed[]
): Promise<{ organizationId: string; names: string[] }> {
  const organizationId = await createTestOrganization();
  const assigneeIds = new Map<string, string>();
  for (const seed of seeds) {
    if (seed.assignee && !assigneeIds.has(seed.assignee)) {
      const user = await createTestUser(organizationId, {
        ...ASSIGNEES[seed.assignee],
      });
      assigneeIds.set(seed.assignee, user.id);
    }
  }
  const names = seeds.map((seed, index) => seed.name ?? `document-${index}`);
  await withDb((db) =>
    db.artifact.createMany({
      data: seeds.map((seed, index) => ({
        organizationId,
        type: ArtifactType.DOCUMENT,
        subtype: seed.subtype ?? ArtifactSubtype.PRD,
        status: seed.status ?? DocumentStatus.Draft,
        name: names[index],
        slug: seed.slug,
        priority: seed.priority,
        assigneeId: seed.assignee ? assigneeIds.get(seed.assignee) : undefined,
        createdAt: new Date(BASE + index * DAY_MS),
        updatedAt: new Date(BASE + (seed.updatedDay ?? index) * DAY_MS),
      })),
    })
  );
  return { organizationId, names };
}
