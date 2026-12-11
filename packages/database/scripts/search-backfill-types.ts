import type { SearchEntityType } from "@repo/api/src/types/search-entity-kind";

export type ProjectionRow = {
  organizationId: string;
  entityType: SearchEntityType;
  entityId: string;
  title: string;
  body: string | null;
  projectId: string | null;
  assigneeId: string | null;
  status: string | null;
  priority: string | null;
  updatedAt: Date;
  slug: string | null;
  entitySubtype: string | null;
  teamId: string | null;
  anchorEntityId: string | null;
};

export type SourceRow = {
  id: string;
  organizationId: string;
  title: string;
  body: string | null;
  projectId: string | null;
  assigneeId: string | null;
  status: string | null;
  priority: string | null;
  updatedAt: Date;
  slug: string | null;
  entitySubtype: string | null;
  teamId: string | null;
  anchorEntityId: string | null;
};

export type SearchBackfillClient = {
  artifact: {
    findMany(args: {
      where: Record<string, unknown>;
      orderBy: Record<string, unknown>;
      take: number;
      cursor?: { id: string };
      skip?: number;
      select: Record<string, boolean | Record<string, unknown>>;
    }): Promise<
      Array<{
        id: string;
        organizationId: string;
        name: string;
        slug: string | null;
        subtype: string | null;
        projectId: string | null;
        assigneeId: string | null;
        status: string | null;
        priority: string | null;
        updatedAt: Date;
        document: { versions: Array<{ content: string | null }> } | null;
      }>
    >;
  };
  project: {
    findMany(args: {
      where: Record<string, unknown>;
      orderBy: Record<string, unknown>;
      take: number;
      cursor?: { id: string };
      skip?: number;
      select: Record<string, boolean | Record<string, unknown>>;
    }): Promise<
      Array<{
        id: string;
        organizationId: string;
        name: string;
        slug: string | null;
        description: string | null;
        assigneeId: string | null;
        status: string | null;
        priority: string | null;
        updatedAt: Date;
        teams: Array<{ teamId: string }>;
      }>
    >;
  };
  comment: {
    findMany(args: {
      where: Record<string, unknown>;
      orderBy: Record<string, unknown>;
      take: number;
      cursor?: { id: string };
      skip?: number;
      select: Record<string, boolean | Record<string, unknown>>;
    }): Promise<
      Array<{
        id: string;
        plainText: string | null;
        authorId: string;
        updatedAt: Date;
        thread: {
          organizationId: string;
          artifactId: string;
          artifact: { type: string };
        };
      }>
    >;
  };
  pullRequestDetail: {
    findMany(args: {
      where: Record<string, unknown>;
      orderBy: Record<string, unknown>;
      take: number;
      cursor?: { id: string };
      skip?: number;
      select: Record<string, boolean | Record<string, unknown>>;
    }): Promise<
      Array<{
        id: string;
        organizationId: string;
        title: string | null;
        body: string | null;
        branchArtifactId: string;
        branchArtifact: { updatedAt: Date };
      }>
    >;
  };
  branchDetail: {
    findMany(args: {
      where: Record<string, unknown>;
      orderBy: Record<string, unknown>;
      take: number;
      cursor?: { artifactId: string };
      skip?: number;
      select: Record<string, boolean | { select: Record<string, boolean> }>;
    }): Promise<
      Array<{
        artifactId: string;
        organizationId: string;
        branchName: string;
        baseBranch: string | null;
        repositoryFullName: string;
        updatedAt: Date;
        artifact: { priority: string | null };
      }>
    >;
  };
  agentComponent: {
    findMany(args: {
      where: Record<string, unknown>;
      orderBy: Record<string, unknown>;
      take: number;
      cursor?: { id: string };
      skip?: number;
      select: Record<string, boolean>;
    }): Promise<
      Array<{
        id: string;
        organizationId: string;
        componentKind: string;
        name: string | null;
        componentKey: string | null;
        externalComponentId: string;
        description: string | null;
        updatedAt: Date;
        contentHash: string | null;
      }>
    >;
  };
  upsertProjectionRows(rows: ProjectionRow[]): Promise<number>;
  removeStaleAgentComponentProjections(): Promise<number>;
};

export type SearchBackfillCounts = {
  documents: number;
  projects: number;
  comments: number;
  pullRequests: number;
  branches: number;
  agentComponents: number;
  staleAgentComponentsRemoved: number;
  total: number;
};
