import {
  TRANSCRIPT_DOWNLOAD_URL_TTL_SECONDS,
  type TranscriptAccessResponse,
  TranscriptAvailability,
  type TranscriptFileDescriptor,
} from "@repo/api/src/types/desktop-transcripts";
import { getSignedTranscriptDownloadUrl } from "@repo/aws/transcript-storage";
import { type SessionTranscript, withDb } from "@repo/database";
import { BoundedMap } from "@repo/lib/bounded-map";
import {
  deriveTranscriptAvailability,
  hasMainTranscript,
  isTranscriptReadable,
  MAIN_FILE_KEY,
  normalizeSkipReason,
  sessionTranscriptIdentityWhere,
  type TranscriptAvailabilityInput,
} from "./transcript-availability";
import {
  archiveFallbackGroup,
  readTranscriptCopyRows,
} from "./transcript-copy-read";

/**
 * Read path for archived transcripts (FEA-2716 / PLN-1289). Authorizes org +
 * session scope, derives the FR8 availability state per file, and mints (or
 * reuses a cached, still-valid) short-lived signed S3 GET URL only for readable
 * files — and, when the caller names a `fileKey`, only for that file
 * (ISS-12276). Transcript bytes never transit apps/api — the browser fetches raw
 * JSONL directly from S3.
 *
 * Transcripts are looked up by session identity `(computeTargetId,
 * externalSessionId)` — the same identity as `SessionDetail` and the
 * `SessionTranscript` unique key — rather than the nullable `sessionDetailId`
 * FK, so a row uploaded before the metadata lane resolved the link is still
 * surfaced. An eligible logical sibling fills files missing from the requested
 * copy.
 */

export type MintTranscriptDownloadUrl = (
  key: string,
  etag: string | null
) => Promise<string>;

export type TranscriptReadDeps = {
  mintDownloadUrl?: MintTranscriptDownloadUrl;
};

type FindTranscriptAccessInput = {
  id: string;
  organizationId: string;

  fileKey?: string;
  /** Evidence replay is bounded to the archive on the originating target. */
  requestedTargetOnly?: boolean;
  deps?: TranscriptReadDeps;
};

type CachedTranscriptDownloadUrl = { url: string; expiresAtMs: number };

const TRANSCRIPT_SIGNED_URL_CACHE_MAX_ENTRIES = 10_000;

const TRANSCRIPT_SIGNED_URL_CACHE_SAFETY_MARGIN_MS = 60 * 1000;

const transcriptDownloadUrlCache = new BoundedMap<
  string,
  CachedTranscriptDownloadUrl
>(TRANSCRIPT_SIGNED_URL_CACHE_MAX_ENTRIES);

function mintTranscriptDownloadUrl(key: string): Promise<string> {
  return getSignedTranscriptDownloadUrl(key, {
    expiresIn: TRANSCRIPT_DOWNLOAD_URL_TTL_SECONDS,
  });
}

async function defaultMintDownloadUrl(
  key: string,
  etag: string | null
): Promise<string> {
  if (etag === null) {
    return await mintTranscriptDownloadUrl(key);
  }

  const cacheKey = JSON.stringify([key, etag]);
  const now = Date.now();

  const cached = transcriptDownloadUrlCache.get(cacheKey);
  if (
    cached &&
    cached.expiresAtMs - TRANSCRIPT_SIGNED_URL_CACHE_SAFETY_MARGIN_MS > now
  ) {
    return cached.url;
  }

  const url = await mintTranscriptDownloadUrl(key);
  transcriptDownloadUrlCache.set(cacheKey, {
    url,
    expiresAtMs: now + TRANSCRIPT_DOWNLOAD_URL_TTL_SECONDS * 1000,
  });
  return url;
}

function missingDescriptor(fileKey: string): TranscriptFileDescriptor {
  return {
    fileKey,
    availability: TranscriptAvailability.Missing,
    url: null,
    byteSize: null,
    rawSha256: null,
    uploadedAt: null,
    lastObservedAt: null,
    permanentFailureReason: null,
  };
}

type TranscriptDescriptorRow = Pick<
  SessionTranscript,
  | "fileKey"
  | "objectStorageKey"
  | "storedEtag"
  | "rawByteSize"
  | "rawSha256"
  | "permanentFailureReason"
> &
  TranscriptAvailabilityInput;

async function toDescriptor(
  row: TranscriptDescriptorRow,
  mintDownloadUrl: MintTranscriptDownloadUrl,
  requestedFileKey: string | undefined
): Promise<TranscriptFileDescriptor> {
  const availability = deriveTranscriptAvailability(row);
  const isRequested =
    requestedFileKey === undefined || row.fileKey === requestedFileKey;
  const url =
    isRequested && isTranscriptReadable(availability)
      ? await mintDownloadUrl(row.objectStorageKey, row.storedEtag)
      : null;
  return {
    fileKey: row.fileKey,
    availability,
    url,

    byteSize: row.rawByteSize === null ? null : Number(row.rawByteSize),
    rawSha256: row.rawSha256,
    uploadedAt: row.uploadedAt?.toISOString() ?? null,
    lastObservedAt: row.lastObservedAt.toISOString(),

    permanentFailureReason: normalizeSkipReason(row.permanentFailureReason),
  };
}

export const transcriptReadService = {
  async findTranscriptAccess({
    id,
    organizationId,
    fileKey,
    requestedTargetOnly,
    deps,
  }: FindTranscriptAccessInput): Promise<TranscriptAccessResponse | null> {
    const session = await withDb((db) =>
      db.sessionDetail.findFirst({
        where: {
          artifactId: id,
          artifact: { is: { organizationId } },
        },
        select: {
          artifactId: true,
          canonicalCopyId: true,
          mergedLastActivityAt: true,
          computeTargetId: true,
          externalSessionId: true,
          dataSyncLevel: true,
          artifact: { select: { createdById: true } },
        },
      })
    );
    if (!session) {
      return null;
    }

    const canonicalId = requestedTargetOnly
      ? null
      : archiveFallbackGroup(organizationId, {
          ...session,
          ownerId: session.artifact.createdById,
        });
    const rows = canonicalId
      ? ((
          await readTranscriptCopyRows(organizationId, [
            { artifactId: id, canonicalId },
          ])
        ).get(id) ?? [])
      : await withDb((db) =>
          db.sessionTranscript.findMany({
            where: sessionTranscriptIdentityWhere({
              organizationId,
              computeTargetId: session.computeTargetId,
              externalSessionId: session.externalSessionId,
            }),
            orderBy: { fileKey: "asc" },
            select: TRANSCRIPT_DESCRIPTOR_SELECT,
          })
        );

    const mintDownloadUrl = deps?.mintDownloadUrl ?? defaultMintDownloadUrl;
    const files = await Promise.all(
      rows.map((row) => toDescriptor(row, mintDownloadUrl, fileKey))
    );

    if (!hasMainTranscript(rows)) {
      files.unshift(missingDescriptor(MAIN_FILE_KEY));
    }

    return { sessionId: id, files };
  },
};

export const transcriptReadServiceInternalsForTesting = {
  clearDownloadUrlCache: () => transcriptDownloadUrlCache.clear(),
};

const TRANSCRIPT_DESCRIPTOR_SELECT = {
  fileKey: true,
  objectStorageKey: true,
  storedEtag: true,
  rawByteSize: true,
  rawSha256: true,
  permanentFailureReason: true,
  uploadStatus: true,
  uploadedAt: true,
  lastObservedAt: true,
} satisfies Record<keyof TranscriptDescriptorRow, true>;
