import "server-only";

import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  boundSearchText,
  MAX_SEARCH_BODY_CHARS,
  MAX_SEARCH_TITLE_CHARS,
} from "@repo/api/src/types/search";
import {
  isStatusTriggerOwned,
  SearchEntityType,
  type StatusTriggerOwnedEntityType,
} from "@repo/api/src/types/search-entity-kind";
import type { Prisma } from "../generated/client";
import type { TransactionClient } from "../index";
import {
  ALL_SEARCH_BACKFILL_SOURCES,
  parseSearchBackfillSources,
  SearchBackfillSource,
} from "./search-backfill-sources";
import type {
  ProjectionRow,
  SearchBackfillClient,
  SearchBackfillCounts,
  SourceRow,
} from "./search-backfill-types";
import {
  backfillAgentComponentSlug,
  branchSearchBody,
  uuidV7,
} from "./search-backfill-values";

export const DEFAULT_PAGE_SIZE = 500;

function boundTitle(raw: string): string {
  return boundSearchText(raw, MAX_SEARCH_TITLE_CHARS) ?? "";
}

function boundBody(raw: string | null): string | null {
  return boundSearchText(raw, MAX_SEARCH_BODY_CHARS);
}

type SweepContext = {
  client: SearchBackfillClient;
  pageSize: number;
  selected: ReadonlySet<SearchBackfillSource>;
};

async function backfillSource(
  ctx: SweepContext,
  source: SearchBackfillSource,
  readPage: (cursorId: string | null) => Promise<SourceRow[]>
): Promise<number> {
  if (!ctx.selected.has(source)) {
    return 0;
  }

  const { client, pageSize } = ctx;
  let written = 0;
  let cursorId: string | null = null;

  for (;;) {
    const page = await readPage(cursorId);
    if (page.length === 0) {
      break;
    }

    const rows: ProjectionRow[] = page.map((source) => ({
      organizationId: source.organizationId,
      entityType: entityTypeForSource(source),
      entityId: source.id,
      title: boundTitle(source.title),
      body: boundBody(source.body),
      projectId: source.projectId,
      assigneeId: source.assigneeId,
      status: source.status,
      priority: source.priority,
      updatedAt: source.updatedAt,
      slug: source.slug,
      entitySubtype: source.entitySubtype,
      teamId: source.teamId,
      anchorEntityId: source.anchorEntityId,
    }));

    written += await client.upsertProjectionRows(rows);

    if (page.length < pageSize) {
      break;
    }
    cursorId = page.at(-1)?.id ?? null;
    if (cursorId === null) {
      break;
    }
  }

  return written;
}

const ENTITY_TYPE_KEY = "__entityType" as const;

type TaggedSourceRow = SourceRow & { [ENTITY_TYPE_KEY]: SearchEntityType };

function entityTypeForSource(source: SourceRow): SearchEntityType {
  return (source as TaggedSourceRow)[ENTITY_TYPE_KEY];
}

export async function runSearchDocumentBackfill(
  client: SearchBackfillClient,
  options: {
    pageSize?: number;
    sources?: readonly SearchBackfillSource[];
  } = {}
): Promise<SearchBackfillCounts> {
  const ctx: SweepContext = {
    client,
    pageSize: options.pageSize ?? DEFAULT_PAGE_SIZE,
    selected: new Set(options.sources ?? ALL_SEARCH_BACKFILL_SOURCES),
  };
  const { pageSize } = ctx;

  const documents = await backfillSource(
    ctx,
    SearchBackfillSource.Documents,
    async (cursorId) => {
      const page = await client.artifact.findMany({
        where: { type: ArtifactType.Document },
        orderBy: { id: "asc" },
        take: pageSize,
        ...cursorPage(cursorId),
        select: {
          id: true,
          organizationId: true,
          name: true,
          slug: true,
          subtype: true,
          projectId: true,
          assigneeId: true,
          status: true,
          priority: true,
          updatedAt: true,
          document: {
            select: {
              versions: {
                orderBy: { version: "desc" },
                take: 1,
                select: { content: true },
              },
            },
          },
        },
      });
      return page.map((row) => ({
        id: row.id,
        organizationId: row.organizationId,
        title: row.name,
        body: row.document?.versions[0]?.content ?? null,
        projectId: row.projectId,
        assigneeId: row.assigneeId,
        status: row.status,
        priority: row.priority,
        updatedAt: row.updatedAt,
        slug: row.slug,
        entitySubtype: row.subtype,
        teamId: null,
        anchorEntityId: null,
        [ENTITY_TYPE_KEY]: SearchEntityType.Document,
      }));
    }
  );

  const projects = await backfillSource(
    ctx,
    SearchBackfillSource.Projects,
    async (cursorId) => {
      const page = await client.project.findMany({
        where: {},
        orderBy: { id: "asc" },
        take: pageSize,
        ...cursorPage(cursorId),
        select: {
          id: true,
          organizationId: true,
          name: true,
          slug: true,
          description: true,
          assigneeId: true,
          status: true,
          priority: true,
          updatedAt: true,
          teams: {
            take: 1,
            select: { teamId: true },
          },
        },
      });
      return page.map((row) => ({
        id: row.id,
        organizationId: row.organizationId,
        title: row.name,
        body: row.description,
        projectId: row.id,
        assigneeId: row.assigneeId,
        status: row.status,
        priority: row.priority,
        updatedAt: row.updatedAt,
        slug: row.slug,
        entitySubtype: null,
        teamId: row.teams[0]?.teamId ?? null,
        anchorEntityId: null,
        [ENTITY_TYPE_KEY]: SearchEntityType.Project,
      }));
    }
  );

  const comments = await backfillSource(
    ctx,
    SearchBackfillSource.Comments,
    async (cursorId) => {
      const page = await client.comment.findMany({
        where: { deletedAt: null },
        orderBy: { id: "asc" },
        take: pageSize,
        ...cursorPage(cursorId),
        select: {
          id: true,
          plainText: true,
          authorId: true,
          updatedAt: true,
          thread: {
            select: {
              organizationId: true,
              artifactId: true,
              artifact: { select: { type: true } },
            },
          },
        },
      });
      return page.map((row) => ({
        id: row.id,
        organizationId: row.thread.organizationId,
        title: "Comment",
        body: row.plainText,
        projectId: null,
        assigneeId: row.authorId,
        status: null,
        priority: null,
        updatedAt: row.updatedAt,
        slug: null,
        entitySubtype: row.thread.artifact.type,
        teamId: null,
        anchorEntityId: row.thread.artifactId,
        [ENTITY_TYPE_KEY]: SearchEntityType.Comment,
      }));
    }
  );

  const pullRequests = await backfillSource(
    ctx,
    SearchBackfillSource.PullRequests,
    async (cursorId) => {
      const page = await client.pullRequestDetail.findMany({
        where: {},
        orderBy: { id: "asc" },
        take: pageSize,
        ...cursorPage(cursorId),
        select: {
          id: true,
          organizationId: true,
          title: true,
          body: true,
          branchArtifactId: true,
          branchArtifact: { select: { updatedAt: true } },
        },
      });
      return page.map((row) => ({
        id: row.id,
        organizationId: row.organizationId,
        title: row.title ?? "",
        body: row.body,
        projectId: null,
        assigneeId: null,
        status: null,
        priority: null,
        updatedAt: row.branchArtifact.updatedAt,
        slug: null,
        entitySubtype: null,
        teamId: null,
        anchorEntityId: row.branchArtifactId,
        [ENTITY_TYPE_KEY]: SearchEntityType.PullRequest,
      }));
    }
  );

  const branches = await backfillSource(
    ctx,
    SearchBackfillSource.Branches,
    async (cursorId) => {
      const page = await client.branchDetail.findMany({
        where: { deletedAt: null },
        orderBy: { artifactId: "asc" },
        take: pageSize,
        ...cursorPageByArtifactId(cursorId),
        select: {
          artifactId: true,
          organizationId: true,
          branchName: true,
          baseBranch: true,
          repositoryFullName: true,
          updatedAt: true,
          artifact: { select: { priority: true } },
        },
      });
      return page.map((row) => ({
        id: row.artifactId,
        organizationId: row.organizationId,
        title: row.branchName,
        body: branchSearchBody(row.repositoryFullName, row.baseBranch),
        projectId: null,
        assigneeId: null,
        status: null,
        priority: row.artifact.priority,
        updatedAt: row.updatedAt,
        slug: null,
        entitySubtype: null,
        teamId: null,
        anchorEntityId: null,
        [ENTITY_TYPE_KEY]: SearchEntityType.Branch,
      }));
    }
  );

  const agentComponents = await backfillSource(
    ctx,
    SearchBackfillSource.AgentComponents,
    async (cursorId) => {
      const page = await client.agentComponent.findMany({
        where: { uninstalledAt: null },
        orderBy: { id: "asc" },
        take: pageSize,
        ...cursorPage(cursorId),
        select: {
          id: true,
          organizationId: true,
          componentKind: true,
          name: true,
          componentKey: true,
          externalComponentId: true,
          description: true,
          updatedAt: true,
          contentHash: true,
        },
      });
      return page.map((row) => ({
        id: row.id,
        organizationId: row.organizationId,
        title: row.name ?? row.componentKey ?? row.externalComponentId,
        body: row.description,
        projectId: null,
        assigneeId: null,
        status: null,
        priority: null,
        updatedAt: row.updatedAt,
        slug: backfillAgentComponentSlug(
          row.componentKind,
          row.componentKey,
          row.name,
          row.contentHash
        ),
        entitySubtype: row.componentKind,
        teamId: null,
        anchorEntityId: null,
        [ENTITY_TYPE_KEY]: SearchEntityType.AgentComponent,
      }));
    }
  );

  const staleAgentComponentsRemoved = ctx.selected.has(
    SearchBackfillSource.AgentComponents
  )
    ? await client.removeStaleAgentComponentProjections()
    : 0;

  return {
    documents,
    projects,
    comments,
    pullRequests,
    branches,
    agentComponents,
    staleAgentComponentsRemoved,
    total:
      documents +
      projects +
      comments +
      pullRequests +
      branches +
      agentComponents,
  };
}

function cursorPage(
  cursorId: string | null
): { cursor: { id: string }; skip: number } | Record<string, never> {
  if (cursorId === null) {
    return {};
  }
  return { cursor: { id: cursorId }, skip: 1 };
}

function cursorPageByArtifactId(
  cursorId: string | null
): { cursor: { artifactId: string }; skip: number } | Record<string, never> {
  if (cursorId === null) {
    return {};
  }
  return { cursor: { artifactId: cursorId }, skip: 1 };
}

async function upsertRowsRaw(
  tx: TransactionClient,
  rows: ProjectionRow[]
): Promise<number> {
  if (rows.length === 0) {
    return 0;
  }

  const { Prisma } = await import("../generated/client");

  const values = rows.map(
    (r) =>
      Prisma.sql`(${uuidV7()}::uuid, ${r.organizationId}::uuid, ${r.entityType}, ${r.entityId}::uuid, ${r.title}, ${r.body}, ${r.projectId ? Prisma.sql`${r.projectId}::uuid` : Prisma.sql`NULL`}, ${r.assigneeId ? Prisma.sql`${r.assigneeId}::uuid` : Prisma.sql`NULL`}, ${freshStatusSql(Prisma, r)}, ${r.priority}, ${r.updatedAt}, ${r.slug}, ${r.entitySubtype}, ${r.teamId ? Prisma.sql`${r.teamId}::uuid` : Prisma.sql`NULL`}, ${r.anchorEntityId ? Prisma.sql`${r.anchorEntityId}::uuid` : Prisma.sql`NULL`})`
  );

  const result = await tx.$executeRaw`
    INSERT INTO "search_document" (
      "id", "organization_id", "entity_type", "entity_id",
      "title", "body", "project_id", "assignee_id", "status", "priority",
      "updated_at", "slug", "entity_subtype", "team_id", "anchor_entity_id"
    )
    VALUES ${Prisma.join(values)}
    ON CONFLICT ("organization_id", "entity_type", "entity_id")
    DO UPDATE SET
      "title" = EXCLUDED."title",
      "body" = EXCLUDED."body",
      "project_id" = EXCLUDED."project_id",
      "assignee_id" = EXCLUDED."assignee_id",
      "status" = EXCLUDED."status",
      "priority" = EXCLUDED."priority",
      "updated_at" = EXCLUDED."updated_at",
      "slug" = EXCLUDED."slug",
      "entity_subtype" = EXCLUDED."entity_subtype",
      "team_id" = EXCLUDED."team_id",
      "anchor_entity_id" = EXCLUDED."anchor_entity_id"
  `;

  return result;
}

async function removeStaleAgentComponentProjectionsRaw(
  tx: TransactionClient
): Promise<number> {
  return await tx.$executeRaw`
    DELETE FROM "search_document" sd
    WHERE sd."entity_type" = ${SearchEntityType.AgentComponent}
      AND NOT EXISTS (
        SELECT 1
        FROM "agent_components" ac
        WHERE ac."id" = sd."entity_id"
          AND ac."uninstalled_at" IS NULL
      )
  `;
}

type PrismaDelegateMethods = {
  artifact: Pick<TransactionClient["artifact"], "findMany">;
  project: Pick<TransactionClient["project"], "findMany">;
  comment: Pick<TransactionClient["comment"], "findMany">;
  pullRequestDetail: Pick<TransactionClient["pullRequestDetail"], "findMany">;
  branchDetail: Pick<TransactionClient["branchDetail"], "findMany">;
  agentComponent: Pick<TransactionClient["agentComponent"], "findMany">;
};

export function toSearchBackfillClient(
  tx: TransactionClient
): SearchBackfillClient {
  const pinnedDelegates: PrismaDelegateMethods = {
    artifact: tx.artifact,
    project: tx.project,
    comment: tx.comment,
    pullRequestDetail: tx.pullRequestDetail,
    branchDetail: tx.branchDetail,
    agentComponent: tx.agentComponent,
  };
  const readClient = pinnedDelegates as unknown as Pick<
    SearchBackfillClient,
    | "artifact"
    | "project"
    | "comment"
    | "pullRequestDetail"
    | "branchDetail"
    | "agentComponent"
  >;
  return {
    ...readClient,
    upsertProjectionRows: (rows) => upsertRowsRaw(tx, rows),
    removeStaleAgentComponentProjections: () =>
      removeStaleAgentComponentProjectionsRaw(tx),
  };
}

export async function runSearchDocumentBackfillFromArgv(
  client: SearchBackfillClient,
  argv: readonly string[]
): Promise<{
  counts: SearchBackfillCounts;
  sources: readonly SearchBackfillSource[];
}> {
  const sources =
    parseSearchBackfillSources(argv) ?? ALL_SEARCH_BACKFILL_SOURCES;
  const counts = await runSearchDocumentBackfill(client, { sources });
  return { counts, sources };
}

async function main(): Promise<void> {
  const { withDb } = await import("../index");
  const { counts, sources } = await withDb.tx(
    (tx) =>
      runSearchDocumentBackfillFromArgv(
        toSearchBackfillClient(tx),
        process.argv.slice(2)
      ),
    { timeout: 15 * 60 * 1000, maxWait: 30 * 1000 }
  );
  console.info(
    `[backfill-search-documents] committed: ${counts.total} projection rows over sources=${sources.join(",")} (documents=${counts.documents}, projects=${counts.projects}, comments=${counts.comments}, pullRequests=${counts.pullRequests}, branches=${counts.branches}, agentComponents=${counts.agentComponents}; staleAgentComponentsRemoved=${counts.staleAgentComponentsRemoved}).`
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(realpathSync(resolve(process.argv[1]))).href
) {
  main().catch((error) => {
    console.error("[backfill-search-documents] failed:", error);
    process.exitCode = 1;
  });
}

export type {
  ProjectionRow,
  SearchBackfillClient,
  SearchBackfillCounts,
} from "./search-backfill-types";

function freshStatusSql(prisma: typeof Prisma, r: ProjectionRow): Prisma.Sql {
  if (isStatusTriggerOwned(r.entityType)) {
    const readSource = STATUS_SOURCE_READS[r.entityType];
    return prisma.sql`COALESCE((${readSource(prisma, r.entityId, r.organizationId)}), ${r.status})`;
  }
  return prisma.sql`${r.status}`;
}

const STATUS_SOURCE_READS: Record<
  StatusTriggerOwnedEntityType,
  (
    prisma: typeof Prisma,
    entityId: string,
    organizationId: string
  ) => Prisma.Sql
> = {
  [SearchEntityType.Document]: (prisma, entityId, organizationId) =>
    prisma.sql`SELECT a."status" FROM "artifacts" AS a WHERE a."id" = ${entityId}::uuid AND a."organization_id" = ${organizationId}::uuid`,
};
