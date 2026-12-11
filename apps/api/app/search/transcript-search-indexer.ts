import { TranscriptUploadStatus } from "@repo/api/src/types/desktop-transcripts";
import {
  boundSearchText,
  MAX_SEARCH_BODY_CHARS,
} from "@repo/api/src/types/search";
import { getTranscriptObjectBytesRange } from "@repo/aws/transcript-storage";
import { withDb } from "@repo/database";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { waitUntil } from "@vercel/functions";
import { MAIN_FILE_KEY } from "@/app/agent-sessions/transcript-availability";
import { IndexKeyOrigin, resolveByAnyIndexKey } from "@/lib/index-key-lookup";
import {
  agentSessionProjection,
  searchIndexService,
} from "./search-index-service";
import { extractTranscriptSearchText } from "./transcript-search-text";

const TRANSCRIPT_SEARCH_READ_BYTES = MAX_SEARCH_BODY_CHARS * 20;

export type TranscriptIndexInput = {
  organizationId: string;
  computeTargetId: string;
  externalSessionId: string;
  fileKey: string;
  identityOrigin?: TranscriptIdentityOrigin;
};

export const TranscriptIdentityOrigin = {
  Stored: "stored",
  Wire: "wire",
} as const;
export type TranscriptIdentityOrigin =
  (typeof TranscriptIdentityOrigin)[keyof typeof TranscriptIdentityOrigin];

export type TranscriptSearchIndexDeps = {
  readTranscriptBytes?: (
    key: string,
    maxBytes: number
  ) => Promise<Buffer | null>;
};

export const transcriptSearchIndexService = {
  indexAfterCommit(
    input: TranscriptIndexInput,
    deps?: TranscriptSearchIndexDeps
  ): void {
    const work = indexTranscript(input, deps).catch((error) => {
      log.error("search_transcript_index_failed", {
        organizationId: input.organizationId,
        computeTargetId: input.computeTargetId,
        externalSessionId: input.externalSessionId,
        fileKey: input.fileKey,
        error: parseError(error),
      });
    });
    waitUntil(work);
  },

  index(
    input: TranscriptIndexInput,
    deps?: TranscriptSearchIndexDeps
  ): Promise<boolean> {
    return indexTranscript(input, deps);
  },
};

async function indexTranscript(
  input: TranscriptIndexInput,
  deps?: TranscriptSearchIndexDeps
): Promise<boolean> {
  if (input.fileKey !== MAIN_FILE_KEY) {
    return false;
  }

  const session = await loadIndexableSession(input);
  if (session === null || !session.searchIncludeTranscripts) {
    return false;
  }
  if (session.objectStorageKey === null) {
    return false;
  }

  const read = deps?.readTranscriptBytes ?? getTranscriptObjectBytesRange;
  const bytes = await read(
    session.objectStorageKey,
    TRANSCRIPT_SEARCH_READ_BYTES
  );
  if (bytes === null) {
    return false;
  }

  const body = boundSearchText(
    extractTranscriptSearchText(bytes.toString("utf8")),
    MAX_SEARCH_BODY_CHARS
  );

  await searchIndexService.upsert(
    agentSessionProjection({
      artifactId: session.artifactId,
      organizationId: input.organizationId,
      title: session.title,
      body,
      userId: session.userId,
      priority: session.priority,
      updatedAt: session.updatedAt,
    })
  );
  return true;
}

type IndexableSession = {
  artifactId: string;
  title: string;
  userId: string | null;
  priority: string | null;
  updatedAt: Date;
  searchIncludeTranscripts: boolean;
  objectStorageKey: string | null;
};

function loadIndexableSession(
  input: TranscriptIndexInput
): Promise<IndexableSession | null> {
  return withDb(async (db) => {
    const origin = indexKeyOriginFor(input);
    const session = await resolveByAnyIndexKey(
      input.externalSessionId,
      (candidate) =>
        db.sessionDetail.findFirst({
          where: {
            computeTargetId: input.computeTargetId,
            externalSessionId: candidate,
            artifact: { is: { organizationId: input.organizationId } },
          },
          select: {
            artifactId: true,
            nameOverride: true,
            artifact: {
              select: {
                name: true,
                assigneeId: true,
                priority: true,
                updatedAt: true,
                organization: { select: { searchIncludeTranscripts: true } },
              },
            },
          },
        }),
      origin
    );
    if (session === null) {
      return null;
    }

    const transcript = await resolveByAnyIndexKey(
      input.externalSessionId,
      (candidate) =>
        db.sessionTranscript.findFirst({
          where: {
            organizationId: input.organizationId,
            computeTargetId: input.computeTargetId,
            externalSessionId: candidate,
            fileKey: MAIN_FILE_KEY,
            uploadStatus: TranscriptUploadStatus.Uploaded,
          },
          select: { objectStorageKey: true },
        }),
      origin
    );

    const detail = session.record;
    return {
      artifactId: detail.artifactId,
      title: detail.nameOverride ?? detail.artifact.name,
      userId: detail.artifact.assigneeId,
      priority: detail.artifact.priority,
      updatedAt: detail.artifact.updatedAt,
      searchIncludeTranscripts:
        detail.artifact.organization.searchIncludeTranscripts,
      objectStorageKey: transcript?.record.objectStorageKey ?? null,
    };
  });
}

function indexKeyOriginFor(input: TranscriptIndexInput): IndexKeyOrigin {
  if (input.identityOrigin === TranscriptIdentityOrigin.Stored) {
    return IndexKeyOrigin.Stored;
  }
  return IndexKeyOrigin.Wire;
}
