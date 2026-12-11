import { CustomFieldQueryRejection } from "@repo/api/src/types/custom-field-list-query";
import {
  type Result,
  Result as ResultHelpers,
} from "@repo/api/src/types/result";
import { Prisma, withDb } from "@repo/database";
import { getPrismaErrorCode } from "@/lib/db-utils";
import {
  type CompiledListQuery,
  compileListQuery,
  type ListOffsetWindow,
} from "@/lib/list-compiler/compile-list-query";
import { LIST_PAGE_SNAPSHOT_TX_TIMEOUT_MS } from "@/lib/list-compiler/run-list-page";
import { resolveDocumentListCustomFields } from "./document-list-custom-field-sql";
import { documentListDefinition } from "./document-list-definition";
import { documentListLegacyRequest } from "./document-list-legacy-request";
import type { DocumentListQueryOptions } from "./document-list-options";

export type DocumentListCompileResult = Result<
  CompiledListQuery,
  CustomFieldQueryRejection
>;

export async function compileDocumentList(
  options: Omit<DocumentListQueryOptions, "limit" | "offset">,
  now: Date
): Promise<DocumentListCompileResult> {
  const { scope, expression, search } = documentListLegacyRequest(options);
  const custom = await resolveDocumentListCustomFields(
    expression,
    options.organizationId,
    { legacyDateValues: true }
  );
  if (!custom.ok) {
    return ResultHelpers.err(custom.rejection);
  }
  const compiled = compileListQuery(
    documentListDefinition(scope, now, custom.fields),
    { expression, search, limit: 1 }
  );
  if (!compiled.ok) {
    throw new Error(
      `compileDocumentList: a legacy request compiled to a refusal (${compiled.refused.code})`
    );
  }
  return ResultHelpers.ok(compiled.compiled);
}

export async function readDocumentListIds(
  compiled: CompiledListQuery,
  window: ListOffsetWindow
): Promise<string[]> {
  const rows = await withDb((db) =>
    db.$queryRaw<{ id: string }[]>(compiled.offsetPageSql(window))
  );
  return rows.map((row) => row.id);
}

export async function readDocumentListCandidateIds(
  compiled: CompiledListQuery,
  within?: readonly string[]
): Promise<string[]> {
  const rows = await withDb((db) =>
    db.$queryRaw<{ id: string }[]>(
      within
        ? Prisma.sql`SELECT c.id FROM (${compiled.idSql}) c WHERE c.id = ANY(${within}::uuid[])`
        : compiled.idSql
    )
  );
  return rows.map((row) => row.id);
}

export async function countDocumentList(
  compiled: CompiledListQuery
): Promise<number> {
  const [row] = await withDb((db) =>
    db.$queryRaw<{ total: number }[]>(compiled.countSql)
  );
  return Number(row?.total ?? 0);
}

export async function inDocumentListSnapshot<T>(
  read: () => Promise<T>
): Promise<T> {
  return await withDb.tx(read, {
    isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
    timeout: LIST_PAGE_SNAPSHOT_TX_TIMEOUT_MS,
  });
}

export async function refusingOnSnapshotTimeout<T, E>(
  read: () => Promise<Result<T, E>>
): Promise<Result<T, E | typeof CustomFieldQueryRejection.FilterTooBroad>> {
  try {
    return await read();
  } catch (error) {
    if (getPrismaErrorCode(error) === TRANSACTION_TIMEOUT_ERROR_CODE) {
      return ResultHelpers.err(CustomFieldQueryRejection.FilterTooBroad);
    }
    throw error;
  }
}

export function hasCustomFieldDimension(
  options: Pick<
    DocumentListQueryOptions,
    "customFieldFilters" | "customFieldSort"
  >
): boolean {
  return Boolean(
    options.customFieldSort ||
      (options.customFieldFilters && options.customFieldFilters.length > 0)
  );
}

const TRANSACTION_TIMEOUT_ERROR_CODE = "P2028";
