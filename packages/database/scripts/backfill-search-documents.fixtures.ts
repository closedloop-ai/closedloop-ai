import { ArtifactType } from "@repo/api/src/types/artifact";
import { SearchEntityType } from "@repo/api/src/types/search-entity-kind";
import {
  ALL_SEARCH_BACKFILL_SOURCES,
  SearchBackfillSource,
} from "./search-backfill-sources";
import type {
  ProjectionRow,
  SearchBackfillClient,
} from "./search-backfill-types";

export const ORG_A = "00000000-0000-0000-0000-00000000000a";
export const ORG_B = "00000000-0000-0000-0000-00000000000b";

export const AT = new Date("2026-07-22T00:00:00.000Z");

export type ArtifactRecord = {
  id: string;
  organizationId: string;
  type: string;
  name: string;
  slug: string | null;
  subtype: string | null;
  projectId: string | null;
  assigneeId: string | null;
  status: string | null;
  priority: string | null;
  updatedAt: Date;
  content: string | null;
};
export type ProjectRecord = {
  id: string;
  organizationId: string;
  name: string;
  slug: string | null;
  description: string | null;
  assigneeId: string | null;
  status: string | null;
  priority: string | null;
  updatedAt: Date;
  teamIds: string[];
};
export type CommentRecord = {
  id: string;
  plainText: string | null;
  authorId: string;
  updatedAt: Date;
  deletedAt: Date | null;
  thread: {
    organizationId: string;
    artifactId: string;
    artifactType: string;
  };
};
export type PullRequestRecord = {
  id: string;
  organizationId: string;
  title: string | null;
  body: string | null;
  branchArtifactId: string;
  branchUpdatedAt: Date;
};
export type BranchRecord = {
  artifactId: string;
  organizationId: string;
  branchName: string;
  baseBranch: string | null;
  repositoryFullName: string;
  priority: string | null;
  updatedAt: Date;
  deletedAt: Date | null;
};
export type AgentComponentRecord = {
  id: string;
  organizationId: string;
  componentKind: string;
  name: string | null;
  componentKey: string | null;
  externalComponentId: string;
  description: string | null;
  updatedAt: Date;
  uninstalledAt: Date | null;
  contentHash?: string | null;
};

export type SourceReadCalls = Record<SearchBackfillSource, number>;

function zeroReadCalls(): SourceReadCalls {
  return Object.fromEntries(
    ALL_SEARCH_BACKFILL_SOURCES.map((source) => [source, 0])
  ) as SourceReadCalls;
}

export function makeFakeClient(seed: {
  artifacts: ArtifactRecord[];
  projects: ProjectRecord[];
  comments?: CommentRecord[];
  pullRequests?: PullRequestRecord[];
  branches?: BranchRecord[];
  agentComponents?: AgentComponentRecord[];
}): {
  client: SearchBackfillClient;
  store: Map<string, ProjectionRow>;
  upsertCalls: number;
  readCalls: SourceReadCalls;
} {
  const store = new Map<string, ProjectionRow>();
  const readCalls = zeroReadCalls();
  let upsertCalls = 0;

  function pageById<T extends { id: string }>(
    all: T[],
    args: { take: number; cursor?: { id: string }; skip?: number }
  ): T[] {
    const sorted = [...all].sort((a, b) => (a.id < b.id ? -1 : 1));
    let start = 0;
    if (args.cursor) {
      const idx = sorted.findIndex((r) => r.id === args.cursor?.id);
      start = idx === -1 ? sorted.length : idx + (args.skip ?? 0);
    }
    return sorted.slice(start, start + args.take);
  }

  function pageByArtifactId<T extends { artifactId: string }>(
    all: T[],
    args: { take: number; cursor?: { artifactId: string }; skip?: number }
  ): T[] {
    const sorted = [...all].sort((a, b) =>
      a.artifactId < b.artifactId ? -1 : 1
    );
    let start = 0;
    if (args.cursor) {
      const idx = sorted.findIndex(
        (r) => r.artifactId === args.cursor?.artifactId
      );
      start = idx === -1 ? sorted.length : idx + (args.skip ?? 0);
    }
    return sorted.slice(start, start + args.take);
  }

  const client: SearchBackfillClient = {
    artifact: {
      findMany: (args) => {
        readCalls[SearchBackfillSource.Documents] += 1;
        const matched = seed.artifacts.filter(
          (a) => a.type === (args.where as { type?: string }).type
        );
        return Promise.resolve(
          pageById(matched, args).map((a) => ({
            id: a.id,
            organizationId: a.organizationId,
            name: a.name,
            slug: a.slug,
            subtype: a.subtype,
            projectId: a.projectId,
            assigneeId: a.assigneeId,
            status: a.status,
            priority: a.priority,
            updatedAt: a.updatedAt,
            document:
              a.content === null
                ? { versions: [] }
                : { versions: [{ content: a.content }] },
          }))
        );
      },
    },
    project: {
      findMany: (args) => {
        readCalls[SearchBackfillSource.Projects] += 1;
        return Promise.resolve(
          pageById(seed.projects, args).map((p) => ({
            id: p.id,
            organizationId: p.organizationId,
            name: p.name,
            slug: p.slug,
            description: p.description,
            assigneeId: p.assigneeId,
            status: p.status,
            priority: p.priority,
            updatedAt: p.updatedAt,
            teams: p.teamIds.map((teamId) => ({ teamId })),
          }))
        );
      },
    },
    comment: {
      findMany: (args) => {
        readCalls[SearchBackfillSource.Comments] += 1;
        const live = (seed.comments ?? []).filter((c) => c.deletedAt === null);
        return Promise.resolve(
          pageById(live, args).map((c) => ({
            id: c.id,
            plainText: c.plainText,
            authorId: c.authorId,
            updatedAt: c.updatedAt,
            thread: {
              organizationId: c.thread.organizationId,
              artifactId: c.thread.artifactId,
              artifact: { type: c.thread.artifactType },
            },
          }))
        );
      },
    },
    pullRequestDetail: {
      findMany: (args) => {
        readCalls[SearchBackfillSource.PullRequests] += 1;
        return Promise.resolve(
          pageById(seed.pullRequests ?? [], args).map((pr) => ({
            id: pr.id,
            organizationId: pr.organizationId,
            title: pr.title,
            body: pr.body,
            branchArtifactId: pr.branchArtifactId,
            branchArtifact: { updatedAt: pr.branchUpdatedAt },
          }))
        );
      },
    },
    branchDetail: {
      findMany: (args) => {
        readCalls[SearchBackfillSource.Branches] += 1;
        const live = (seed.branches ?? []).filter((b) => b.deletedAt === null);
        return Promise.resolve(
          pageByArtifactId(live, args).map((b) => ({
            artifactId: b.artifactId,
            organizationId: b.organizationId,
            branchName: b.branchName,
            baseBranch: b.baseBranch,
            repositoryFullName: b.repositoryFullName,
            updatedAt: b.updatedAt,
            artifact: { priority: b.priority },
          }))
        );
      },
    },
    agentComponent: {
      findMany: (args) => {
        readCalls[SearchBackfillSource.AgentComponents] += 1;
        const live = (seed.agentComponents ?? []).filter(
          (c) => c.uninstalledAt === null
        );
        return Promise.resolve(
          pageById(live, args).map((c) => ({
            id: c.id,
            organizationId: c.organizationId,
            componentKind: c.componentKind,
            name: c.name,
            componentKey: c.componentKey,
            externalComponentId: c.externalComponentId,
            description: c.description,
            updatedAt: c.updatedAt,
            contentHash: c.contentHash ?? null,
          }))
        );
      },
    },
    upsertProjectionRows: (rows) => {
      upsertCalls += 1;
      for (const row of rows) {
        store.set(
          `${row.organizationId}|${row.entityType}|${row.entityId}`,
          row
        );
      }
      return Promise.resolve(rows.length);
    },
    removeStaleAgentComponentProjections: () => {
      const liveIds = new Set(
        (seed.agentComponents ?? [])
          .filter((c) => c.uninstalledAt === null)
          .map((c) => c.id)
      );
      let removed = 0;
      for (const [key, row] of store) {
        if (
          row.entityType === SearchEntityType.AgentComponent &&
          !liveIds.has(row.entityId)
        ) {
          store.delete(key);
          removed += 1;
        }
      }
      return Promise.resolve(removed);
    },
  };

  return {
    client,
    store,
    readCalls,
    get upsertCalls() {
      return upsertCalls;
    },
  } as {
    client: SearchBackfillClient;
    store: Map<string, ProjectionRow>;
    upsertCalls: number;
    readCalls: SourceReadCalls;
  };
}

export function artifact(
  over: Partial<ArtifactRecord> & { id: string }
): ArtifactRecord {
  return {
    organizationId: ORG_A,
    type: "DOCUMENT",
    name: "Doc",
    slug: null,
    subtype: null,
    projectId: null,
    assigneeId: null,
    status: null,
    priority: null,
    updatedAt: AT,
    content: null,
    ...over,
  };
}
export function project(
  over: Partial<ProjectRecord> & { id: string }
): ProjectRecord {
  return {
    organizationId: ORG_A,
    name: "Proj",
    slug: null,
    description: null,
    assigneeId: null,
    status: null,
    priority: null,
    updatedAt: AT,
    teamIds: [],
    ...over,
  };
}
export function comment(
  over: Partial<CommentRecord> & { id: string }
): CommentRecord {
  return {
    plainText: null,
    authorId: "author-1",
    updatedAt: AT,
    deletedAt: null,
    thread: {
      organizationId: ORG_A,
      artifactId: "session-artifact-0",
      artifactType: ArtifactType.Session,
    },
    ...over,
  };
}
export function pullRequest(
  over: Partial<PullRequestRecord> & { id: string }
): PullRequestRecord {
  return {
    organizationId: ORG_A,
    title: null,
    body: null,
    branchArtifactId: "branch-artifact-1",
    branchUpdatedAt: AT,
    ...over,
  };
}
export function branch(
  over: Partial<BranchRecord> & { artifactId: string }
): BranchRecord {
  return {
    organizationId: ORG_A,
    branchName: "feature/x",
    baseBranch: null,
    repositoryFullName: "acme/repo",
    priority: null,
    updatedAt: AT,
    deletedAt: null,
    ...over,
  };
}
export function agentComponent(
  over: Partial<AgentComponentRecord> & { id: string }
): AgentComponentRecord {
  return {
    organizationId: ORG_A,
    componentKind: "skill",
    name: null,
    componentKey: null,
    externalComponentId: "ext-1",
    description: null,
    updatedAt: AT,
    uninstalledAt: null,
    ...over,
  };
}
