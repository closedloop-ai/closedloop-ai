import {
  CUSTOM_FIELD_FILTER_MAX_MATCHED_ENTITIES,
  type CustomFieldQueryRejection,
} from "@repo/api/src/types/custom-field-list-query";
import type {
  DocumentListContinuation,
  DocumentListPage,
  DocumentWithProject,
} from "@repo/api/src/types/document";
import {
  DOCUMENT_LIST_MAX_LIMIT,
  normalizeDocumentType,
} from "@repo/api/src/types/document";
import {
  type Result,
  Result as ResultHelpers,
} from "@repo/api/src/types/result";
import { log } from "@repo/observability/log";
import type { CompiledListQuery } from "@/lib/list-compiler/compile-list-query";
import { hydrateDocumentList } from "./document-list-hydrate";
import {
  compileDocumentList,
  countDocumentList,
  hasCustomFieldDimension,
  inDocumentListSnapshot,
  readDocumentListCandidateIds,
  readDocumentListIds,
  refusingOnSnapshotTimeout,
} from "./document-list-offset-read";
import type { DocumentListQueryOptions } from "./document-list-options";
import {
  readsOnlyIssues,
  resolveDocumentListHasMore,
  resolveDocumentListSkip,
  resolveDocumentListTake,
} from "./document-list-query";
import { resolveDocumentSectionPage } from "./document-list-sections";

export type DocumentListReadResult<T> = Result<T, CustomFieldQueryRejection>;

export const documentListService = {
  async findPageWithCustomFields(
    options: DocumentListQueryOptions
  ): Promise<DocumentListReadResult<DocumentListPage>> {
    const now = new Date();
    return await inDocumentListSnapshot(() =>
      documentListService.readPageInSnapshot(options, now)
    );
  },

  async findArrayWithContinuation(
    options: DocumentListQueryOptions
  ): Promise<DocumentListReadResult<DocumentListArrayPage>> {
    if (options.limit !== undefined) {
      const page = await documentListService.findPageWithCustomFields(options);
      return page.ok ? ResultHelpers.ok(toArrayPage(page.value)) : page;
    }
    const read = () => readUnbounded(options, new Date());
    if (!hasCustomFieldDimension(options)) {
      return await read();
    }
    return await refusingOnSnapshotTimeout(() => inDocumentListSnapshot(read));
  },

  async readPageInSnapshot(
    options: DocumentListQueryOptions,
    now: Date
  ): Promise<DocumentListReadResult<DocumentListPage>> {
    const compiled = await compileDocumentList(options, now);
    if (!compiled.ok) {
      return compiled;
    }
    if (options.groupBy !== undefined) {
      return ResultHelpers.ok(await readSectionPage(options, compiled.value));
    }
    const take = resolveDocumentListTake(options.limit);
    const skip = resolveDocumentListSkip(take, options.offset) ?? 0;
    const ids = await readDocumentListIds(compiled.value, { take, skip });
    const items = await hydrateDocumentList(ids, options.organizationId, {
      withCustomFields: true,
      withDependencyCounts: readsOnlyIssues(options),
      withParentIds: true,
    });
    const total = await countDocumentList(compiled.value);
    return ResultHelpers.ok({
      ...appliedTypes(options),
      items,
      total,
      limit: take ?? null,
      offset: skip,
      hasMore: resolveDocumentListHasMore(skip, items.length, total),
    });
  },
};

export type DocumentListArrayPage = {
  items: DocumentWithProject[];
  continuation: DocumentListContinuation;
};

async function readUnbounded(
  options: DocumentListQueryOptions,
  now: Date
): Promise<DocumentListReadResult<DocumentListArrayPage>> {
  const compiled = await compileDocumentList(options, now);
  if (!compiled.ok) {
    return compiled;
  }
  const ids = await readDocumentListIds(compiled.value, { skip: 0 });
  if (ids.length > LARGE_UNBOUNDED_READ_IDS) {
    log.warn("document list unbounded read is large", {
      level: "warn",
      status: "warn",
      organizationId: options.organizationId,
      idCount: ids.length,
    });
  }
  const items = await hydrateDocumentList(ids, options.organizationId, {
    withCustomFields: true,
    withDependencyCounts: readsOnlyIssues(options),
    withParentIds: true,
    admittedBy: hasCustomFieldDimension(options) ? undefined : compiled.value,
  });
  return ResultHelpers.ok({
    items,
    continuation: {
      total: items.length,
      offset: 0,
      pageCount: items.length,
      hasMore: false,
    },
  });
}

async function readSectionPage(
  options: DocumentListQueryOptions,
  compiled: CompiledListQuery
): Promise<DocumentListPage> {
  const grouping = options.groupBy;
  const ordering = options.sectionOrdering;
  if (grouping === undefined || ordering === undefined) {
    throw new Error(
      "readSectionPage: groupBy and sectionOrdering are resolved by the caller"
    );
  }
  const pageSize =
    resolveDocumentListTake(options.limit) ?? DOCUMENT_LIST_MAX_LIMIT;
  const pageIndex = options.pageIndex ?? 0;
  const page = await resolveDocumentSectionPage({
    candidateIds: await readDocumentListCandidateIds(compiled),
    groupBy: grouping,
    ordering,
    organizationId: options.organizationId,
    pageIndex,
    pageSize,
    sort: options.sort,
  });
  return {
    ...appliedTypes(options),
    hasMore: pageIndex + 1 < page.totalPages,
    items: await hydrateDocumentList(page.ids, options.organizationId, {
      withCustomFields: true,
      withDependencyCounts: readsOnlyIssues(options),
      withParentIds: false,
    }),
    limit: pageSize,
    offset: 0,
    ordering,
    pageIndex,
    rowsBefore: page.rowsBefore,
    sections: page.sections.map((section) => ({
      continued: section.continued,
      documentIds: section.ids,
      total: section.total,
    })),
    total: page.total,
    totalPages: page.totalPages,
  };
}

function appliedTypes(
  options: Pick<DocumentListQueryOptions, "types">
): Pick<DocumentListPage, "appliedTypes"> {
  return options.types
    ? { appliedTypes: [...new Set(options.types.map(normalizeDocumentType))] }
    : {};
}

function toArrayPage(page: DocumentListPage): DocumentListArrayPage {
  return {
    items: page.items,
    continuation: {
      total: page.total,
      offset: page.offset,
      pageCount: page.items.length,
      hasMore: page.hasMore,
    },
  };
}

const LARGE_UNBOUNDED_READ_IDS = CUSTOM_FIELD_FILTER_MAX_MATCHED_ENTITIES;
