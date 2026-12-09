import { ArtifactType } from "@repo/api/src/types/artifact";
import { BATCH_MUTATION_ENTITY_LIMIT } from "@repo/api/src/types/batch-mutation-limits";
import {
  type BatchQuerySelectionError,
  BatchQuerySelectionErrorCode,
  batchQuerySelectionError,
} from "@repo/api/src/types/batch-query-selection";
import type { CustomFieldQueryRejection } from "@repo/api/src/types/custom-field-list-query";
import {
  type Result,
  Result as ResultHelpers,
  Status,
} from "@repo/api/src/types/result";
import { Prisma, type TransactionClient, withDb } from "@repo/database";
import { resolveProjectId } from "@/lib/identifier-utils";
import { badRequestResponse, notFoundResponse } from "@/lib/route-utils";
import {
  compileDocumentList,
  hasCustomFieldDimension,
  inDocumentListSnapshot,
  refusingOnSnapshotTimeout,
} from "./document-list-offset-read";
import type { DocumentListQueryOptions } from "./document-list-options";
import { withResolvedDateWindow } from "./document-list-query";
import { notFrozenTemplateSql } from "./frozen-template";
import type { BatchDocumentSelection } from "./validators";

export type BatchSelectionBody = {
  documentIds?: string[];
  selection?: BatchDocumentSelection;
};

export const BatchSelectionArm = {
  Ids: "ids",
  Query: "query",
} as const;
export type BatchSelectionArm =
  (typeof BatchSelectionArm)[keyof typeof BatchSelectionArm];

export type BatchSelectionPlan = {
  arm: BatchSelectionArm;
  documentIds: string[];
};

export type BatchSelectionScope = {
  organizationId: string;
  viewerUserId: string;
};

export async function resolveBatchSelection(
  body: BatchSelectionBody,
  scope: BatchSelectionScope
): Promise<Result<BatchSelectionPlan, BatchQuerySelectionError>> {
  if (body.documentIds !== undefined) {
    return ResultHelpers.ok({
      arm: BatchSelectionArm.Ids,
      documentIds: body.documentIds,
    });
  }
  if (body.selection === undefined) {
    return ResultHelpers.err(
      batchQuerySelectionError(BatchQuerySelectionErrorCode.SelectionEmpty, {
        resolvedTotal: 0,
      })
    );
  }
  const resolved = await resolveQuerySelection(body.selection, scope);
  if (!resolved.ok) {
    return ResultHelpers.err(resolved.error);
  }
  return ResultHelpers.ok({
    arm: BatchSelectionArm.Query,
    documentIds: resolved.value,
  });
}

export async function withLockedBatchSelection<T>(
  plan: BatchSelectionPlan,
  organizationId: string,
  run: (tx: TransactionClient, documentIds: string[]) => Promise<T>
): Promise<Result<T, BatchQuerySelectionError>> {
  return await withDb.tx(async (tx) => {
    const held = await lockBatchSelection(tx, plan, organizationId);
    if (!held.ok) {
      return ResultHelpers.err(held.error);
    }
    return ResultHelpers.ok(await run(tx, held.value));
  });
}

async function lockBatchSelection(
  tx: TransactionClient,
  plan: BatchSelectionPlan,
  organizationId: string
): Promise<Result<string[], BatchQuerySelectionError>> {
  if (plan.arm === BatchSelectionArm.Ids) {
    return ResultHelpers.ok(plan.documentIds);
  }
  const held = await lockSelectedDocumentRows(
    tx,
    plan.documentIds,
    organizationId
  );
  const heldIds = new Set(held.map((row) => row.id));
  const surviving = plan.documentIds.filter((id) => heldIds.has(id));
  if (surviving.length === 0) {
    return ResultHelpers.err(
      batchQuerySelectionError(BatchQuerySelectionErrorCode.SelectionEmpty, {
        resolvedTotal: 0,
      })
    );
  }
  return ResultHelpers.ok(surviving);
}

function lockSelectedDocumentRows(
  tx: TransactionClient,
  documentIds: string[],
  organizationId: string
): Promise<{ id: string }[]> {
  if (documentIds.length === 0) {
    return Promise.resolve([]);
  }
  const documentIdSql = Prisma.join(
    documentIds.map((documentId) => Prisma.sql`${documentId}::uuid`)
  );
  return tx.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT "id"
    FROM "artifacts"
    WHERE "id" IN (${documentIdSql})
      AND "organization_id" = ${organizationId}::uuid
      AND "type" = ${ArtifactType.Document}::"ArtifactType"
      ${notFrozenTemplateSql()}
    ORDER BY "id" ASC
    FOR NO KEY UPDATE
  `);
}

async function resolveQuerySelection(
  selection: BatchDocumentSelection,
  scope: BatchSelectionScope
): Promise<Result<string[], BatchQuerySelectionError>> {
  const { organizationId } = scope;
  const { projectId, customFieldFilters, ...listQuery } = selection.query;

  let resolvedProjectId: string | undefined;
  if (projectId) {
    const found = await resolveProjectId(projectId, organizationId);
    if (!found) {
      return ResultHelpers.err(
        batchQuerySelectionError(
          BatchQuerySelectionErrorCode.SelectionProjectNotFound,
          { reason: projectId }
        )
      );
    }
    resolvedProjectId = found;
  }
  const options: DocumentListQueryOptions = {
    ...withResolvedDateWindow(listQuery),
    customFieldFilters,
    organizationId,
    projectId: resolvedProjectId,
    viewerUserId: scope.viewerUserId,
  };
  const excludedIds = selection.excludedIds ?? [];
  const read = () => readSelection(options, excludedIds, new Date());

  const selected = hasCustomFieldDimension(options)
    ? await refusingOnSnapshotTimeout(() => inDocumentListSnapshot(read))
    : await read();
  if (!selected.ok) {
    return ResultHelpers.err(
      batchQuerySelectionError(
        BatchQuerySelectionErrorCode.SelectionFilterRejected,
        { reason: selected.error }
      )
    );
  }
  return boundedSelection(selected.value);
}

async function readSelection(
  options: DocumentListQueryOptions,
  excludedIds: readonly string[],
  now: Date
): Promise<Result<SelectionRead, CustomFieldQueryRejection>> {
  const compiled = await compileDocumentList(options, now);
  if (!compiled.ok) {
    return compiled;
  }
  const deselected = deselectedSql(excludedIds);
  const rows = await withDb((db) =>
    db.$queryRaw<{ id: string }[]>(
      compiled.value.offsetPageSql({
        skip: 0,
        take: BATCH_MUTATION_ENTITY_LIMIT + 1,
        andWhere: deselected,
      })
    )
  );
  if (rows.length <= BATCH_MUTATION_ENTITY_LIMIT) {
    return ResultHelpers.ok({
      ids: rows.map((row) => row.id),
      resolvedTotal: null,
    });
  }
  const from = compiled.value.fromSql;
  const where =
    deselected === undefined
      ? compiled.value.whereSql
      : Prisma.sql`(${compiled.value.whereSql}) AND ${deselected}`;
  const [row] = await withDb((db) =>
    db.$queryRaw<{ total: number }[]>(
      Prisma.sql`SELECT count(*)::int AS total FROM ${from} WHERE ${where}`
    )
  );
  return ResultHelpers.ok({ ids: [], resolvedTotal: Number(row?.total ?? 0) });
}

function boundedSelection(
  read: SelectionRead
): Result<string[], BatchQuerySelectionError> {
  if (read.resolvedTotal !== null) {
    return ResultHelpers.err(
      batchQuerySelectionError(BatchQuerySelectionErrorCode.SelectionTooLarge, {
        resolvedTotal: read.resolvedTotal,
      })
    );
  }
  if (read.ids.length === 0) {
    return ResultHelpers.err(
      batchQuerySelectionError(BatchQuerySelectionErrorCode.SelectionEmpty, {
        resolvedTotal: 0,
      })
    );
  }
  return ResultHelpers.ok(read.ids);
}

function deselectedSql(excludedIds: readonly string[]): Prisma.Sql | undefined {
  if (excludedIds.length === 0) {
    return undefined;
  }
  return Prisma.sql`a.id <> ALL(${[...excludedIds]}::uuid[])`;
}

export function batchSelectionErrorResponse(error: BatchQuerySelectionError) {
  const metadata = { code: error.code, details: error.details };
  if (error.status === Status.NotFound) {
    return notFoundResponse("Project", metadata);
  }
  return badRequestResponse(error.message, metadata);
}

type SelectionRead = { ids: string[]; resolvedTotal: number | null };
