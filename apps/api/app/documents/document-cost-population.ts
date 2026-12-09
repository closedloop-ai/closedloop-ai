import { ArtifactType } from "@repo/api/src/types/artifact";
import { DocumentType } from "@repo/api/src/types/document";
import type { DocumentCostScope } from "@repo/api/src/types/document-costs";
import {
  type Result,
  Result as ResultHelpers,
} from "@repo/api/src/types/result";
import { Prisma, withDb } from "@repo/database";
import { parseProjectArtifactBoardFilterSearch } from "@/app/artifacts/project-artifact-board-query";
import { boardListMatchSql } from "@/app/artifacts/project-artifact-board-roots";
import { resolveBoardStatusEvidence } from "@/app/artifacts/project-artifact-board-status-evidence";
import {
  boardBranchStatusMapSql,
  boardFiltersReadBranchStatus,
  boardFiltersReadDescendantStatus,
} from "@/app/artifacts/project-artifact-branch-status-sql";
import { refusingOnSnapshotTimeout } from "./document-list-offset-read";
import type { DocumentListQueryOptions } from "./document-list-options";
import {
  compileDocumentMetricList,
  type DocumentMetricCompileError,
  metricScopeHasCustomFieldDimension,
} from "./document-metric-list-compile";
import { SUMMARY_SNAPSHOT_TX_OPTIONS } from "./document-summary-service";

export async function readScopedCostPopulation(
  organizationId: string,
  userId: string,
  scope: DocumentCostScope,
  now: Date
): Promise<Result<string[], DocumentMetricCompileError>> {
  const options = costPopulationOptions(organizationId, userId, scope);
  return await inSnapshot(options, async () => {
    const compiled = await compileDocumentMetricList(options, now);
    if (!compiled.ok) {
      return compiled;
    }
    const rows = await withDb((db) =>
      db.$queryRaw<{ id: string }[]>(
        Prisma.sql`SELECT c.id FROM (${compiled.value.idSql}) c ORDER BY c.id`
      )
    );
    return ResultHelpers.ok(rows.map((row) => row.id));
  });
}

export async function withScopedCostPredicate<T>(
  organizationId: string,
  userId: string,
  scope: DocumentCostScope,
  now: Date,
  read: (populationSql: Prisma.Sql) => Promise<T>
): Promise<Result<T, DocumentCostScopeError>> {
  const options = costPopulationOptions(organizationId, userId, scope);
  const listMatch = projectListPopulationSql(organizationId, userId, scope);
  if (listMatch !== undefined && !listMatch.ok) {
    return listMatch;
  }
  const anyType =
    listMatch?.value ?? anyArtifactTypePopulationSql(organizationId, scope);
  return await inSnapshot(options, async () => {
    if (anyType !== undefined) {
      return ResultHelpers.ok(await read(anyType));
    }
    const compiled = await compileDocumentMetricList(options, now);
    if (!compiled.ok) {
      return compiled;
    }
    return ResultHelpers.ok(await read(compiled.value.idSql));
  });
}

function costPopulationOptions(
  organizationId: string,
  userId: string,
  scope: DocumentCostScope
): Omit<DocumentListQueryOptions, "limit" | "offset"> &
  Pick<DocumentCostScope, "listQuery"> {
  return {
    ...scope,
    types: scope.types ?? [...DOCUMENT_COST_DEFAULT_TYPES],
    organizationId,
    viewerUserId: userId,
  };
}

function inSnapshot<T>(
  options: Parameters<typeof compileDocumentMetricList>[0],
  read: () => Promise<Result<T, DocumentMetricCompileError>>
): Promise<Result<T, DocumentMetricCompileError>> {
  const inTx = () => withDb.tx(read, SUMMARY_SNAPSHOT_TX_OPTIONS);
  return metricScopeHasCustomFieldDimension(options)
    ? refusingOnSnapshotTimeout(inTx)
    : inTx();
}

function anyArtifactTypePopulationSql(
  organizationId: string,
  scope: DocumentCostScope
): Prisma.Sql | undefined {
  if (scope.projectId === undefined) {
    return undefined;
  }
  // ISS-14615: the Branches tab's population, the branch half of the same
  // project predicate.
  const types = projectScopeArtifactTypes(scope);
  if (types === undefined) {
    return undefined;
  }
  return Prisma.sql`
    SELECT a.id FROM artifacts a
    WHERE a.organization_id = ${organizationId}::uuid
      AND a.project_id = ${scope.projectId}::uuid
      AND a.type = ANY(${[...types]}::"ArtifactType"[])`;
}

export const DOCUMENT_COST_DEFAULT_TYPES = [
  DocumentType.Prd,
  DocumentType.ImplementationPlan,
  DocumentType.Doc,
] as const;

const COST_ELIGIBLE_ARTIFACT_TYPE: Record<ArtifactType, boolean> = {
  [ArtifactType.Branch]: true,
  [ArtifactType.Deployment]: false,
  [ArtifactType.Document]: true,
  [ArtifactType.Session]: false,
  [ArtifactType.StorybookStory]: false,
};

const COST_ELIGIBLE_ARTIFACT_TYPES = Object.entries(COST_ELIGIBLE_ARTIFACT_TYPE)
  .filter(([, eligible]) => eligible)
  .map(([type]) => type);

function projectScopeArtifactTypes(
  scope: DocumentCostScope
): readonly string[] | undefined {
  if (scope.allArtifactTypes === true) {
    return COST_ELIGIBLE_ARTIFACT_TYPES;
  }
  return scope.branchesOnly === true ? [ArtifactType.Branch] : undefined;
}

/**
 * ISS-14615: a scoped cost read refuses project list filters it cannot decode,
 * and the related sessions filter, whose attribution-evidence gate this read
 * does not open.
 */
export const ProjectListCostRejection = {
  InvalidFilters:
    "projectListFilters is not a project list filter this read prices",
} as const;
export type ProjectListCostRejection =
  (typeof ProjectListCostRejection)[keyof typeof ProjectListCostRejection];

export type DocumentCostScopeError =
  | DocumentMetricCompileError
  | ProjectListCostRejection;

/**
 * ISS-14615: a filtered All Artifacts project view's population — every
 * cost-eligible artifact of the project its list filters match, by the board's
 * own predicate, so the cost covers what the view's matching total counts.
 * `undefined` when the scope carries no project list filters.
 */
function projectListPopulationSql(
  organizationId: string,
  userId: string,
  scope: DocumentCostScope
): Result<Prisma.Sql, ProjectListCostRejection> | undefined {
  if (scope.projectListFilters === undefined || scope.projectId === undefined) {
    return undefined;
  }
  const filters = parseProjectArtifactBoardFilterSearch(
    scope.projectListFilters
  );
  if (filters === null || (filters.relatedSessionIds?.length ?? 0) > 0) {
    return ResultHelpers.err(ProjectListCostRejection.InvalidFilters);
  }
  // The board's match predicate reads Branch statuses from `status_map`,
  // which the board's own reads bind as a CTE.
  const statuses = boardFiltersReadBranchStatus(filters)
    ? Prisma.sql`(${boardBranchStatusMapSql(
        organizationId,
        scope.projectId,
        boardFiltersReadDescendantStatus(filters)
      )})`
    : Prisma.sql`'{}'::jsonb`;
  return ResultHelpers.ok(Prisma.sql`
    SELECT a.id FROM artifacts a
    CROSS JOIN (SELECT ${statuses} AS statuses) status_map
    WHERE ${boardListMatchSql({
      filters,
      organizationId,
      projectId: scope.projectId,
      statusEvidence: resolveBoardStatusEvidence(filters),
      viewerUserId: userId,
    })}
      AND a.type = ANY(${COST_ELIGIBLE_ARTIFACT_TYPES}::"ArtifactType"[])`);
}
