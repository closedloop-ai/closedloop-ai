import { LinkType } from "@repo/api/src/types/artifact";
import type { Priority } from "@repo/api/src/types/common";
import { IssueStatus } from "@repo/api/src/types/document";
import { TagColor } from "@repo/api/src/types/tag";
import { ArtifactSubtype, ArtifactType } from "@repo/database";
import { type Mock, vi } from "vitest";
import { mockWithDbCall } from "../../utils/db-helpers";
import {
  ASSIGNEE_ID,
  ORGANIZATION_ID,
  PROJECT_ID,
} from "./assigned-artifact-tree.ids";
import {
  anchorDateWindow,
  anchorFavoritesPredicate,
  anchorHideCompleted,
  anchorOrderBy,
  anchorPriorityFilter,
  anchorProjectFilter,
  anchorStatusFilter,
  anchorTagPredicate,
  type EmittedHideCompleted,
  type EmittedPriorityFilter,
  flattenSqlValues,
  sqlText,
  typeComparisons,
} from "./assigned-artifact-tree.sql-readers";

export type TestArtifact = {
  id: string;
  organizationId: string;
  projectId: string | null;
  assigneeId: string | null;
  type: ArtifactType;
  subtype: string | null;
  updatedAt: Date;
  name: string;
  sortOrder: number | null;
  createdAt: Date;
  assignee: null;
  status: string;
  priority: Priority | null;
  tagIds: string[];
  favoritedBy: string[];
};

export type TestLink = {
  organizationId: string;
  sourceId: string;
  targetId: string;
  linkType: LinkType;
  sortOrder: number | null;
  metadata: null;
  createdAt: Date;
};

type ArtifactWhere = {
  organizationId: string;
  id?: { in: string[] };
};

type TagArtifactWhere = {
  artifactId: { in: string[] };
  tag?: { organizationId: string };
};

type LinkWhere = {
  organizationId: string;
  linkType: LinkType;
  targetId?: { in: string[] };
  sourceId?: { in: string[] };
};

export type AssignedTreeHarness = {
  mockDb: MockDb;
  seedGraph: (artifacts: TestArtifact[], links: TestLink[]) => void;
  anchorCall: (index?: number) => unknown;
  anchorQueryText: () => string;
  anchorQueryValues: () => unknown[];
  anchorTypeComparisons: () => {
    excluded: string[];
    required: string[];
  };
};

export function createAssignedTreeHarness(): AssignedTreeHarness {
  const mockDb = createMockDb();
  mockWithDbCall(mockDb);
  return {
    mockDb,
    seedGraph: (artifacts, links) => seedGraph(mockDb, artifacts, links),
    anchorCall: (index = 0) => mockDb.$queryRaw.mock.calls[index]?.[0],
    anchorQueryText: () => anchorQueryText(mockDb),
    anchorQueryValues: () => anchorQueryValues(mockDb),
    anchorTypeComparisons: () => anchorTypeComparisons(mockDb),
  };
}

export type MockDb = {
  artifact: { findMany: Mock };
  artifactLink: { findMany: Mock };
  tagArtifact: { findMany: Mock };
  $queryRaw: Mock;
};

function createMockDb(): MockDb {
  return {
    artifact: { findMany: vi.fn() },
    artifactLink: { findMany: vi.fn() },
    tagArtifact: { findMany: vi.fn() },
    $queryRaw: vi.fn(),
  };
}

function anchorQueryText(db: MockDb): string {
  return db.$queryRaw.mock.calls.map((call) => sqlText(call[0])).join("\n");
}

function anchorTypeComparisons(db: MockDb): {
  excluded: string[];
  required: string[];
} {
  const all = db.$queryRaw.mock.calls.map((call) => typeComparisons(call[0]));
  return {
    excluded: all.flatMap((entry) => entry.excluded),
    required: all.flatMap((entry) => entry.required),
  };
}

function anchorQueryValues(db: MockDb): unknown[] {
  return db.$queryRaw.mock.calls.flatMap((call) => flattenSqlValues(call[0]));
}

function seedGraph(
  mockDb: MockDb,
  artifacts: TestArtifact[],
  links: TestLink[]
): void {
  mockDb.$queryRaw.mockImplementation((sql: unknown) => {
    const values = flattenSqlValues(sql);
    if (!(values.includes(ORGANIZATION_ID) && values.includes(ASSIGNEE_ID))) {
      return Promise.resolve([]);
    }
    const limit = values.find(
      (value): value is number => typeof value === "number"
    );
    const { excluded, required } = typeComparisons(sql);
    const statuses = anchorStatusFilter(sql);
    const priorities = anchorPriorityFilter(sql);
    const tagPredicate = anchorTagPredicate(sql);
    const projects = anchorProjectFilter(sql);
    const favorites = anchorFavoritesPredicate(sql);
    const hideCompleted = anchorHideCompleted(sql);
    const dateWindow = anchorDateWindow(sql);
    const order = anchorOrderBy(sql);
    const matched = artifacts
      .filter((row) => {
        if (
          row.organizationId !== ORGANIZATION_ID ||
          excluded.includes(row.type)
        ) {
          return false;
        }
        if (statuses !== null && !statuses.includes(row.status)) {
          return false;
        }
        if (priorities !== null && !matchesEmittedPriority(row, priorities)) {
          return false;
        }
        if (tagPredicate !== null && !matchesEmittedTags(row, tagPredicate)) {
          return false;
        }
        if (
          projects !== null &&
          (row.projectId === null || !projects.includes(row.projectId))
        ) {
          return false;
        }
        if (favorites !== null && !matchesEmittedFavorites(row, favorites)) {
          return false;
        }
        if (dateWindow !== null && !withinEmittedWindow(row, dateWindow)) {
          return false;
        }
        if (hideCompleted !== null) {
          const completed = isEmittedCompleted(row, hideCompleted);
          if (hideCompleted.negated ? completed : !completed) {
            return false;
          }
        }
        return (
          row.assigneeId === ASSIGNEE_ID &&
          (required.length === 0 || required.includes(row.type))
        );
      })
      .sort((a, b) => compareByEmittedOrder(a, b, order))
      .slice(0, limit ?? artifacts.length);
    return Promise.resolve(matched.map((row) => ({ id: row.id })));
  });

  mockDb.artifact.findMany.mockImplementation(
    ({ where }: { where: ArtifactWhere }) => {
      const scoped = artifacts.filter(
        (row) => row.organizationId === where.organizationId
      );
      const ids = where.id?.in ?? [];
      return Promise.resolve(scoped.filter((row) => ids.includes(row.id)));
    }
  );

  mockDb.tagArtifact.findMany.mockImplementation(
    ({ where }: { where: TagArtifactWhere }) =>
      Promise.resolve(
        artifacts
          .filter((row) => where.artifactId.in.includes(row.id))
          .flatMap((row) =>
            row.tagIds.map((tagId) => ({
              artifactId: row.id,
              tagId,
              tag: {
                id: tagId,
                name: `tag ${tagId}`,
                color: TagColor.Blue,
                organizationId: row.organizationId,
              },
            }))
          )
          .filter(
            (relation) =>
              where.tag === undefined ||
              relation.tag.organizationId === where.tag.organizationId
          )
      )
  );

  mockDb.artifactLink.findMany.mockImplementation(
    ({ where }: { where: LinkWhere }) =>
      Promise.resolve(
        links
          .filter(
            (row) =>
              row.organizationId === where.organizationId &&
              row.linkType === where.linkType &&
              (where.targetId
                ? where.targetId.in.includes(row.targetId)
                : (where.sourceId?.in.includes(row.sourceId) ?? false))
          )
          .sort(
            (a, b) =>
              a.createdAt.getTime() - b.createdAt.getTime() ||
              a.sourceId.localeCompare(b.sourceId)
          )
      )
  );
}

export function artifact(
  id: string,
  overrides: Partial<TestArtifact> = {}
): TestArtifact {
  return {
    id,
    organizationId: ORGANIZATION_ID,
    projectId: PROJECT_ID,
    assigneeId: null,
    type: ArtifactType.DOCUMENT,
    subtype: ArtifactSubtype.PRD,
    name: id,
    sortOrder: null,
    createdAt: new Date("2026-07-03T00:00:00.000Z"),
    updatedAt: new Date("2026-07-03T00:00:00.000Z"),
    assignee: null,
    status: IssueStatus.Todo,
    priority: null,
    tagIds: [],
    favoritedBy: [],
    ...overrides,
  };
}

export function link(
  sourceId: string,
  targetId: string,
  overrides: Partial<TestLink> = {}
): TestLink {
  return {
    organizationId: ORGANIZATION_ID,
    sourceId,
    targetId,
    linkType: LinkType.Produces,
    sortOrder: null,
    metadata: null,
    createdAt: new Date("2026-07-03T00:00:00.000Z"),
    ...overrides,
  };
}

export function collectArtifactIds(result: {
  nodes: { root: { id: string }; children: { id: string }[] }[];
  externalParents: { parent: { id: string } }[];
}): string[] {
  const ids: string[] = [];
  for (const node of result.nodes) {
    ids.push(node.root.id, ...node.children.map((child) => child.id));
  }
  for (const entry of result.externalParents) {
    ids.push(entry.parent.id);
  }
  return ids;
}

function matchesEmittedPriority(
  row: TestArtifact,
  emitted: EmittedPriorityFilter
): boolean {
  if (emitted.combinator === "AND") {
    return false;
  }
  if (row.priority === null) {
    return emitted.includesUnset;
  }
  return emitted.members.includes(row.priority);
}

function isEmittedCompleted(
  row: TestArtifact,
  emitted: EmittedHideCompleted
): boolean {
  if (row.type === ArtifactType.DOCUMENT) {
    return row.subtype !== null && emitted.issueSubtypes.includes(row.subtype)
      ? emitted.issue.includes(row.status)
      : emitted.document.includes(row.status);
  }
  return false;
}

function withinEmittedWindow(
  row: TestArtifact,
  emitted: NonNullable<ReturnType<typeof anchorDateWindow>>
): boolean {
  const value = emitted.column === "created_at" ? row.createdAt : row.updatedAt;
  const afterFrom = emitted.fromInclusive
    ? value >= emitted.from
    : value > emitted.from;
  const beforeTo = emitted.toInclusive
    ? value <= emitted.to
    : value < emitted.to;
  return afterFrom && beforeTo;
}

function matchesEmittedTags(
  row: TestArtifact,
  emitted: { tagIds: string[]; negated: boolean; membership: string }
): boolean {
  const anyShared =
    emitted.membership === "NOT IN"
      ? row.tagIds.some((id) => !emitted.tagIds.includes(id))
      : row.tagIds.some((id) => emitted.tagIds.includes(id));
  return emitted.negated ? !anyShared : anyShared;
}

function matchesEmittedFavorites(
  row: TestArtifact,
  emitted: { userId: string | null; negated: boolean; operator: string }
): boolean {
  if (emitted.userId === null) {
    return true;
  }
  const favorited =
    emitted.operator === "<>"
      ? row.favoritedBy.some((id) => id !== emitted.userId)
      : row.favoritedBy.includes(emitted.userId);
  return emitted.negated ? !favorited : favorited;
}

function compareByEmittedOrder(
  a: TestArtifact,
  b: TestArtifact,
  order: { createdAt: string; id: string } | null
): number {
  if (order === null) {
    return 0;
  }
  const created =
    order.createdAt === "DESC"
      ? b.createdAt.getTime() - a.createdAt.getTime()
      : a.createdAt.getTime() - b.createdAt.getTime();
  if (created !== 0) {
    return created;
  }
  return order.id === "ASC"
    ? a.id.localeCompare(b.id)
    : b.id.localeCompare(a.id);
}
