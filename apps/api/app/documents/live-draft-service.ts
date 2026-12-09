import { Result } from "@repo/api/src/types/result";
import {
  SeedVersionMode,
  type SeedVersionResponse,
} from "@repo/realtime-contract/doc-sync-internal";
import { InternalCallFailure } from "@repo/realtime-server/internal-call";
import type { DocSyncCallResult } from "@/app/doc-sync/internal/internal-client";
import {
  type LiveDocumentPublish,
  publishVersionToLiveDocument,
} from "@/app/doc-sync/internal/seed-state";
import { documentService } from "@/app/documents/document-service";
import { documentVersionService } from "@/app/documents/document-version-service";

export type LiveDraftReset = { applied: boolean; stale: boolean };

export type LiveDraftResetResult = { reset: LiveDraftReset; version: number };

export const LiveDraftResetError = {
  DocumentNotFound: "document_not_found",
  VersionNotFound: "version_not_found",
  SeedFailed: "seed_failed",
} as const;
export type LiveDraftResetError =
  (typeof LiveDraftResetError)[keyof typeof LiveDraftResetError];

export const liveDraftService = {
  async resetToLatest(
    documentId: string,
    organizationId: string
  ): Promise<Result<LiveDraftResetResult, LiveDraftResetError>> {
    const document = await documentService.findByIdSimple(
      documentId,
      organizationId
    );
    if (!document) {
      return Result.err(LiveDraftResetError.DocumentNotFound);
    }
    const latest = await documentVersionService.getLatest(documentId);
    if (!latest) {
      return Result.err(LiveDraftResetError.VersionNotFound);
    }
    const seeded = await seedWithTransientRetry({
      document,
      content: latest.content ?? "",
      version: latest.version,
      mode: SeedVersionMode.Reset,
    });
    if (!seeded.ok) {
      return Result.err(LiveDraftResetError.SeedFailed);
    }
    return Result.ok({
      reset: { applied: seeded.value.applied, stale: seeded.value.stale },
      version: latest.version,
    });
  },
};

async function seedWithTransientRetry(
  publish: LiveDocumentPublish
): Promise<DocSyncCallResult<SeedVersionResponse>> {
  let result = await publishVersionToLiveDocument(publish);
  for (
    let attempt = 1;
    attempt < LIVE_DRAFT_RESET_SEED_ATTEMPTS && isTransient(result);
    attempt++
  ) {
    result = await publishVersionToLiveDocument(publish);
  }
  return result;
}

const LIVE_DRAFT_RESET_SEED_ATTEMPTS = 2;

const HTTP_TOO_MANY_REQUESTS = 429;
const HTTP_SERVER_ERROR = 500;

function isTransient<T>(result: DocSyncCallResult<T>): boolean {
  if (result.ok) {
    return false;
  }
  if (result.failure === InternalCallFailure.Unreachable) {
    return true;
  }
  return (
    result.failure === InternalCallFailure.Rejected &&
    result.status !== undefined &&
    (result.status === HTTP_TOO_MANY_REQUESTS ||
      result.status >= HTTP_SERVER_ERROR)
  );
}
