import {
  resolveVersionFingerprint,
  routableComponentHashKey,
  routableComponentSlug,
} from "@repo/api/src/types/agent-component-analytics";
import {
  boundSearchText,
  MAX_SEARCH_TITLE_CHARS,
} from "@repo/api/src/types/search";
import {
  SearchEntityType,
  STATUS_TRIGGER_OWNED_ENTITY_TYPES,
} from "@repo/api/src/types/search-entity-kind";
import { Prisma, withDb } from "@repo/database";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { waitUntil } from "@vercel/functions";
import { projectionValuesRow } from "./search-document-values";

export type SearchProjectionInput = {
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

export type SearchProjectionKey = {
  organizationId: string;
  entityType: SearchEntityType;
  entityId: string;
};

export const searchIndexService = {
  async upsert(input: SearchProjectionInput): Promise<void> {
    await searchIndexService.upsertMany([input]);
  },

  async upsertMany(inputs: readonly SearchProjectionInput[]): Promise<void> {
    if (inputs.length === 0) {
      return;
    }
    const rows = Prisma.join(inputs.map(projectionValuesRow));
    await withDb(
      (db) =>
        db.$executeRaw`
        INSERT INTO "search_document" (
          "id", "organization_id", "entity_type", "entity_id",
          "title", "body", "project_id", "assignee_id", "status", "priority",
          "updated_at", "slug", "entity_subtype", "team_id", "anchor_entity_id"
        )
        VALUES ${rows}
        ON CONFLICT ("organization_id", "entity_type", "entity_id")
        DO UPDATE SET
          "title" = EXCLUDED."title",
          "body" = EXCLUDED."body",
          "project_id" = EXCLUDED."project_id",
          "assignee_id" = EXCLUDED."assignee_id",
          "status" = CASE
            WHEN "search_document"."entity_type" IN (${Prisma.join(STATUS_TRIGGER_OWNED_ENTITY_TYPES)})
              THEN "search_document"."status"
            ELSE EXCLUDED."status"
          END,
          "priority" = EXCLUDED."priority",
          "updated_at" = EXCLUDED."updated_at",
          "slug" = EXCLUDED."slug",
          "entity_subtype" = EXCLUDED."entity_subtype",
          "team_id" = EXCLUDED."team_id",
          "anchor_entity_id" = EXCLUDED."anchor_entity_id"
      `
    );
  },

  async remove(key: SearchProjectionKey): Promise<void> {
    await searchIndexService.removeMany([key]);
  },

  async removeMany(keys: readonly SearchProjectionKey[]): Promise<void> {
    if (keys.length === 0) {
      return;
    }
    const groups = groupRemovalKeys(keys);
    await withDb(async (db) => {
      for (const group of groups.values()) {
        const ids = Prisma.join(
          group.entityIds.map((id) => Prisma.sql`${id}::uuid`)
        );
        await db.$executeRaw`
          DELETE FROM "search_document"
          WHERE "organization_id" = ${group.organizationId}::uuid
            AND "entity_type" = ${group.entityType}
            AND "entity_id" IN (${ids})
        `;
      }
    });
  },

  indexAfterCommit(input: SearchProjectionInput): void {
    runBestEffort(
      () => searchIndexService.upsert(input),
      "search_index_upsert_failed",
      {
        organizationId: input.organizationId,
        entityType: input.entityType,
        entityId: input.entityId,
      }
    );
  },

  removeAfterCommit(key: SearchProjectionKey): void {
    runBestEffort(
      () => searchIndexService.remove(key),
      "search_index_remove_failed",
      {
        organizationId: key.organizationId,
        entityType: key.entityType,
        entityId: key.entityId,
      }
    );
  },

  indexManyAfterCommit(inputs: readonly SearchProjectionInput[]): void {
    if (inputs.length === 0) {
      return;
    }
    runBestEffort(
      () => searchIndexService.upsertMany(inputs),
      "search_index_upsert_many_failed",
      { count: String(inputs.length) }
    );
  },

  removeManyAfterCommit(keys: readonly SearchProjectionKey[]): void {
    if (keys.length === 0) {
      return;
    }
    runBestEffort(
      () => searchIndexService.removeMany(keys),
      "search_index_remove_many_failed",
      { count: String(keys.length) }
    );
  },

  async updateTitle(key: SearchProjectionKey, title: string): Promise<void> {
    const bounded = boundSearchText(title, MAX_SEARCH_TITLE_CHARS) ?? "";
    await withDb(
      (db) =>
        db.$executeRaw`
        UPDATE "search_document"
        SET "title" = ${bounded}
        WHERE "organization_id" = ${key.organizationId}::uuid
          AND "entity_type" = ${key.entityType}
          AND "entity_id" = ${key.entityId}::uuid
      `
    );
  },

  updateTitleAfterCommit(key: SearchProjectionKey, title: string): void {
    runBestEffort(
      () => searchIndexService.updateTitle(key, title),
      "search_index_update_title_failed",
      {
        organizationId: key.organizationId,
        entityType: key.entityType,
        entityId: key.entityId,
      }
    );
  },

  async updatePriority(
    key: SearchProjectionKey,
    priority: string | null
  ): Promise<void> {
    await withDb(
      (db) =>
        db.$executeRaw`
        UPDATE "search_document"
        SET "priority" = ${priority}
        WHERE "organization_id" = ${key.organizationId}::uuid
          AND "entity_type" = ${key.entityType}
          AND "entity_id" = ${key.entityId}::uuid
      `
    );
  },

  updatePriorityAfterCommit(
    key: SearchProjectionKey,
    priority: string | null
  ): void {
    runBestEffort(
      () => searchIndexService.updatePriority(key, priority),
      "search_index_update_priority_failed",
      {
        organizationId: key.organizationId,
        entityType: key.entityType,
        entityId: key.entityId,
      }
    );
  },

  async updatePriorityMany(
    scope: SearchProjectionScope,
    entityIds: readonly string[],
    priority: string | null
  ): Promise<void> {
    if (entityIds.length === 0) {
      return;
    }
    const ids = Prisma.join(entityIds.map((id) => Prisma.sql`${id}::uuid`));
    await withDb(
      (db) =>
        db.$executeRaw`
        UPDATE "search_document"
        SET "priority" = ${priority}
        WHERE "organization_id" = ${scope.organizationId}::uuid
          AND "entity_type" = ${scope.entityType}
          AND "entity_id" IN (${ids})
      `
    );
  },

  updatePriorityManyAfterCommit(
    scope: SearchProjectionScope,
    entityIds: readonly string[],
    priority: string | null
  ): void {
    if (entityIds.length === 0) {
      return;
    }
    runBestEffort(
      () => searchIndexService.updatePriorityMany(scope, entityIds, priority),
      "search_index_update_priority_many_failed",
      {
        organizationId: scope.organizationId,
        entityType: scope.entityType,
        count: String(entityIds.length),
      }
    );
  },

  async updateAssigneeMany(
    scope: SearchProjectionScope,
    entityIds: readonly string[],
    assigneeId: string | null
  ): Promise<void> {
    if (entityIds.length === 0) {
      return;
    }
    const ids = Prisma.join(entityIds.map((id) => Prisma.sql`${id}::uuid`));
    await withDb(
      (db) =>
        db.$executeRaw`
        UPDATE "search_document"
        SET "assignee_id" = ${assigneeId}::uuid
        WHERE "organization_id" = ${scope.organizationId}::uuid
          AND "entity_type" = ${scope.entityType}
          AND "entity_id" IN (${ids})
      `
    );
  },

  updateAssigneeManyAfterCommit(
    scope: SearchProjectionScope,
    entityIds: readonly string[],
    assigneeId: string | null
  ): void {
    if (entityIds.length === 0) {
      return;
    }
    runBestEffort(
      () => searchIndexService.updateAssigneeMany(scope, entityIds, assigneeId),
      "search_index_update_assignee_many_failed",
      {
        organizationId: scope.organizationId,
        entityType: scope.entityType,
        count: String(entityIds.length),
      }
    );
  },
};

function runBestEffort(
  task: () => Promise<void>,
  errorEvent: string,
  context: Record<string, string>
): void {
  const work = task().catch((error) => {
    log.error(errorEvent, { ...context, error: parseError(error) });
  });
  waitUntil(work);
}

type RemovalGroup = {
  organizationId: string;
  entityType: SearchEntityType;
  entityIds: string[];
};

function groupRemovalKeys(
  keys: readonly SearchProjectionKey[]
): Map<string, RemovalGroup> {
  const groups = new Map<string, RemovalGroup>();
  for (const key of keys) {
    const groupKey = `${key.organizationId}::${key.entityType}`;
    const existing = groups.get(groupKey);
    if (existing) {
      existing.entityIds.push(key.entityId);
    } else {
      groups.set(groupKey, {
        organizationId: key.organizationId,
        entityType: key.entityType,
        entityIds: [key.entityId],
      });
    }
  }
  return groups;
}

export type DocumentProjectionSource = {
  id: string;
  organizationId: string;
  title: string;
  slug: string;
  entitySubtype: string;
  body: string | null;
  projectId: string | null;
  assigneeId: string | null;
  status: string | null;
  priority: string | null;
  updatedAt: Date;
};

export function documentProjection(
  doc: DocumentProjectionSource
): SearchProjectionInput {
  return {
    organizationId: doc.organizationId,
    entityType: SearchEntityType.Document,
    entityId: doc.id,
    title: doc.title,
    body: doc.body,
    projectId: doc.projectId,
    assigneeId: doc.assigneeId,
    status: doc.status,
    priority: doc.priority,
    updatedAt: doc.updatedAt,
    slug: doc.slug,
    entitySubtype: doc.entitySubtype,
    teamId: null,
    anchorEntityId: null,
  };
}

export type ProjectProjectionSource = {
  id: string;
  organizationId: string;
  name: string;
  slug: string | null;
  teamId: string | null;
  description: string | null;
  assigneeId: string | null;
  status: string | null;
  priority: string | null;
  updatedAt: Date;
};

export function projectProjection(
  project: ProjectProjectionSource
): SearchProjectionInput {
  return {
    organizationId: project.organizationId,
    entityType: SearchEntityType.Project,
    entityId: project.id,
    title: project.name,
    body: project.description,
    projectId: project.id,
    assigneeId: project.assigneeId,
    status: project.status,
    priority: project.priority,
    updatedAt: project.updatedAt,
    slug: project.slug,
    entitySubtype: null,
    teamId: project.teamId,
    anchorEntityId: null,
  };
}

export type AgentSessionProjectionSource = {
  artifactId: string;
  organizationId: string;
  title: string;
  body: string | null;
  userId: string | null;
  priority: string | null;
  updatedAt: Date;
};

export function agentSessionProjection(
  session: AgentSessionProjectionSource
): SearchProjectionInput {
  return {
    organizationId: session.organizationId,
    entityType: SearchEntityType.AgentSession,
    entityId: session.artifactId,
    title: session.title,
    body: session.body,
    projectId: null,
    assigneeId: session.userId,
    status: null,
    priority: session.priority,
    updatedAt: session.updatedAt,
    slug: null,
    entitySubtype: null,
    teamId: null,
    anchorEntityId: null,
  };
}

export type CommentProjectionSource = {
  id: string;
  organizationId: string;
  title: string;
  body: string | null;
  anchorEntityId: string | null;
  anchorEntityType: string | null;
  authorId: string;
  updatedAt: Date;
};

export function commentProjection(
  comment: CommentProjectionSource
): SearchProjectionInput {
  return {
    organizationId: comment.organizationId,
    entityType: SearchEntityType.Comment,
    entityId: comment.id,
    title: comment.title,
    body: comment.body,
    projectId: null,
    assigneeId: comment.authorId,
    status: null,
    priority: null,
    updatedAt: comment.updatedAt,
    slug: null,
    entitySubtype: comment.anchorEntityType,
    teamId: null,
    anchorEntityId: comment.anchorEntityId,
  };
}

export type PullRequestProjectionSource = {
  id: string;
  organizationId: string;
  title: string | null;
  body: string | null;
  branchArtifactId: string;
  updatedAt: Date;
};

export function pullRequestProjection(
  pr: PullRequestProjectionSource
): SearchProjectionInput {
  return {
    organizationId: pr.organizationId,
    entityType: SearchEntityType.PullRequest,
    entityId: pr.id,
    title: pr.title ?? "",
    body: pr.body,
    projectId: null,
    assigneeId: null,
    status: null,
    priority: null,
    updatedAt: pr.updatedAt,
    slug: null,
    entitySubtype: null,
    teamId: null,
    anchorEntityId: pr.branchArtifactId,
  };
}

export type BranchProjectionSource = {
  artifactId: string;
  organizationId: string;
  title: string;
  body: string | null;
  priority: string | null;
  updatedAt: Date;
};

export function branchProjection(
  branch: BranchProjectionSource
): SearchProjectionInput {
  return {
    organizationId: branch.organizationId,
    entityType: SearchEntityType.Branch,
    entityId: branch.artifactId,
    title: branch.title,
    body: branch.body,
    projectId: null,
    assigneeId: null,
    status: null,
    priority: branch.priority,
    updatedAt: branch.updatedAt,
    slug: null,
    entitySubtype: null,
    teamId: null,
    anchorEntityId: null,
  };
}

export type AgentComponentProjectionSource = {
  id: string;
  organizationId: string;
  componentKind: string;
  name: string | null;
  componentKey: string | null;
  externalComponentId: string;
  description: string | null;
  updatedAt: Date;
  contentHash?: string | null;
};

export function agentComponentProjection(
  component: AgentComponentProjectionSource
): SearchProjectionInput {
  const title =
    component.name ?? component.componentKey ?? component.externalComponentId;
  return {
    organizationId: component.organizationId,
    entityType: SearchEntityType.AgentComponent,
    entityId: component.id,
    title,
    body: component.description,
    projectId: null,
    assigneeId: null,
    status: null,
    priority: null,
    updatedAt: component.updatedAt,
    slug: agentComponentSearchSlug(component),
    entitySubtype: component.componentKind,
    teamId: null,
    anchorEntityId: null,
  };
}

function agentComponentSearchSlug(
  component: AgentComponentProjectionSource
): string | null {
  const fingerprint = resolveVersionFingerprint(component.contentHash);
  if (fingerprint) {
    return routableComponentHashKey(
      component.componentKind,
      fingerprint,
      component.componentKey,
      component.name
    );
  }
  return routableComponentSlug(
    component.componentKind,
    component.componentKey,
    component.name
  );
}

export type SearchProjectionScope = Omit<SearchProjectionKey, "entityId">;
