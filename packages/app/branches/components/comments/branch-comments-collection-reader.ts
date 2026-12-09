import type {
  BranchTraceCommentCollectionQuery,
  TraceCommentTarget,
} from "@repo/api/src/types/comment";
import { isAbortError } from "@repo/app/shared/api/api-timeout";
import { COMMENTS_READ_CONCURRENCY } from "@repo/app/shared/components/comments/sessions/comments-scope-model";
import { traceCommentKeys } from "@repo/app/shared/trace-comments/trace-comment-query";
import {
  readTraceCommentCollection,
  type TraceCommentCollectionRead,
  type TraceCommentReadOptions,
  type TraceCommentsDataSource,
} from "@repo/app/shared/trace-comments/trace-comments-data-source";

export type BranchCommentCollection = {
  target: TraceCommentTarget;
  collectionQuery?: BranchTraceCommentCollectionQuery;
};

export type BranchCommentCollectionResult = {
  collection: BranchCommentCollection;
  error: unknown | null;
  read: TraceCommentCollectionRead;
};

export async function readBranchCommentCollections(
  dataSource: TraceCommentsDataSource,
  collections: readonly BranchCommentCollection[],
  options?: TraceCommentReadOptions
): Promise<BranchCommentCollectionResult[]> {
  const results: BranchCommentCollectionResult[] = [];
  for (
    let index = 0;
    index < collections.length;
    index += COMMENTS_READ_CONCURRENCY
  ) {
    options?.signal?.throwIfAborted();
    const chunk = collections.slice(index, index + COMMENTS_READ_CONCURRENCY);
    const chunkResults = await Promise.all(
      chunk.map((collection) =>
        readOneCollection(dataSource, collection, options)
      )
    );
    results.push(...chunkResults);
  }
  return results;
}

export function branchCommentCollectionIdentity(
  collection: BranchCommentCollection
): string {
  return traceCommentKeys
    .target("collection", collection.target, collection.collectionQuery)
    .slice(2)
    .join(":");
}

async function readOneCollection(
  dataSource: TraceCommentsDataSource,
  collection: BranchCommentCollection,
  options: TraceCommentReadOptions | undefined
): Promise<BranchCommentCollectionResult> {
  options?.signal?.throwIfAborted();
  try {
    return {
      collection,
      error: null,
      read: await readTraceCommentCollection(
        dataSource,
        collection.target,
        collection.collectionQuery,
        options
      ),
    };
  } catch (error) {
    if (isAbortError(error)) {
      throw error;
    }
    return {
      collection,
      error,
      read: { comments: [], rejectedCount: 0 },
    };
  }
}

export const BRANCH_COMMENTS_READ_TIMEOUT_MS = 5000;

export const BRANCH_COMMENTS_ERROR_REFETCH_INTERVAL_MS = 30_000;
