import {
  TranscriptAvailability,
  type TranscriptAvailabilitySummary,
  TranscriptUploadStatus,
} from "@repo/api/src/types/desktop-transcripts";
import { TranscriptDisposition } from "@repo/api/src/types/transcript-disposition-constants";
import {
  type TranscriptSkipReason,
  toKnownTranscriptSkipReason,
} from "@repo/api/src/types/transcript-skip-reason-constants";
import {
  dispositionForTerminalSkipReason,
  type SessionTranscriptVerdict,
} from "@repo/api/src/types/transcript-terminal-skip-disposition";
import type { Prisma, SessionTranscript } from "@repo/database";
import type { TranscriptArchiveProgressInput } from "./transcript-archive-progress";

export const MAIN_FILE_KEY = "main";

export function sessionTranscriptIdentityWhere(identity: {
  organizationId: string;
  computeTargetId: string;
  externalSessionId: string;
}): Prisma.SessionTranscriptWhereInput {
  return {
    organizationId: identity.organizationId,
    computeTargetId: identity.computeTargetId,
    externalSessionId: identity.externalSessionId,
  };
}

export function sessionTranscriptIdentitiesWhere(
  organizationId: string,
  identities: readonly {
    computeTargetId: string;
    externalSessionId: string;
  }[]
): Prisma.SessionTranscriptWhereInput {
  return {
    organizationId,
    OR: identities.map((identity) => ({
      computeTargetId: identity.computeTargetId,
      externalSessionId: identity.externalSessionId,
    })),
  };
}

export function hasMainTranscript(
  rows: Pick<SessionTranscript, "fileKey">[]
): boolean {
  return rows.some((row) => row.fileKey === MAIN_FILE_KEY);
}

export function missingMainSummary(): TranscriptAvailabilitySummary {
  return {
    fileKey: MAIN_FILE_KEY,
    availability: TranscriptAvailability.Missing,
    uploadedAt: null,
    permanentFailureReason: null,
  };
}

export type TranscriptAvailabilityInput = Pick<
  SessionTranscript,
  "uploadStatus" | "uploadedAt" | "lastObservedAt"
>;

export type TranscriptAvailabilityRow = TranscriptAvailabilityInput &
  TranscriptArchiveProgressInput &
  Pick<
    SessionTranscript,
    | "computeTargetId"
    | "externalSessionId"
    | "fileKey"
    | "permanentFailureReason"
  >;

export function normalizeSkipReason(
  value: string | null
): TranscriptSkipReason | null {
  return toKnownTranscriptSkipReason(value);
}

export function deriveTranscriptAvailability(
  row: TranscriptAvailabilityInput
): TranscriptAvailability {
  switch (row.uploadStatus) {
    case TranscriptUploadStatus.Uploaded:
      if (row.uploadedAt === null) {
        return TranscriptAvailability.UploadPending;
      }
      return row.lastObservedAt.getTime() > row.uploadedAt.getTime()
        ? TranscriptAvailability.Stale
        : TranscriptAvailability.Available;
    case TranscriptUploadStatus.Failed:
      return TranscriptAvailability.UploadFailed;
    case TranscriptUploadStatus.Skipped:
      return TranscriptAvailability.PermanentlyUnavailable;
    default:
      return TranscriptAvailability.UploadPending;
  }
}

export function isTranscriptReadable(
  availability: TranscriptAvailability
): boolean {
  return (
    availability === TranscriptAvailability.Available ||
    availability === TranscriptAvailability.Stale
  );
}

export function toTranscriptAvailabilitySummary(
  row: Pick<SessionTranscript, "fileKey" | "permanentFailureReason"> &
    TranscriptAvailabilityInput
): TranscriptAvailabilitySummary {
  return {
    fileKey: row.fileKey,
    availability: deriveTranscriptAvailability(row),
    uploadedAt: row.uploadedAt?.toISOString() ?? null,
    permanentFailureReason: normalizeSkipReason(row.permanentFailureReason),
  };
}

export function deriveTranscriptDisposition(
  summaries: TranscriptAvailabilitySummary[]
): TranscriptDisposition {
  return deriveTranscriptVerdict(summaries).disposition;
}

function dispositionForAvailability(
  availability: TranscriptAvailability,
  permanentFailureReason: TranscriptSkipReason | null
): TranscriptDisposition {
  switch (availability) {
    case TranscriptAvailability.Available:
      return TranscriptDisposition.Synced;
    case TranscriptAvailability.Stale:
      return TranscriptDisposition.Stale;
    case TranscriptAvailability.UploadPending:
    case TranscriptAvailability.Missing:
      return TranscriptDisposition.Syncing;
    case TranscriptAvailability.UploadFailed:
      return TranscriptDisposition.FailedTransient;
    case TranscriptAvailability.PermanentlyUnavailable:
      return dispositionForTerminalSkipReason(permanentFailureReason);
    default: {
      const exhaustive: never = availability;
      return exhaustive;
    }
  }
}

export function sessionTranscriptGroupKey(identity: {
  computeTargetId: string;
  externalSessionId: string;
}): string {
  return `${identity.computeTargetId}\u0000${identity.externalSessionId}`;
}

export function deriveTranscriptVerdictsBySession(
  rows: (Pick<
    SessionTranscript,
    | "fileKey"
    | "permanentFailureReason"
    | "computeTargetId"
    | "externalSessionId"
  > &
    TranscriptAvailabilityInput)[]
): Map<string, SessionTranscriptVerdict> {
  const rowsByKey = new Map<string, TranscriptAvailabilitySummary[]>();
  const hasMainByKey = new Map<string, boolean>();
  for (const row of rows) {
    const key = sessionTranscriptGroupKey(row);
    const summaries = rowsByKey.get(key) ?? [];
    summaries.push(toTranscriptAvailabilitySummary(row));
    rowsByKey.set(key, summaries);
    if (row.fileKey === MAIN_FILE_KEY) {
      hasMainByKey.set(key, true);
    }
  }

  const verdictByKey = new Map<string, SessionTranscriptVerdict>();
  for (const [key, summaries] of rowsByKey) {
    if (!hasMainByKey.get(key)) {
      summaries.unshift(missingMainSummary());
    }
    verdictByKey.set(key, deriveTranscriptVerdict(summaries));
  }
  return verdictByKey;
}

export function deriveTranscriptVerdict(
  summaries: TranscriptAvailabilitySummary[]
): SessionTranscriptVerdict {
  const main = summaries.find((summary) => summary.fileKey === MAIN_FILE_KEY);
  if (!main) {
    return {
      disposition: TranscriptDisposition.NeverExpected,
      reason: null,
    };
  }
  return {
    disposition: dispositionForAvailability(
      main.availability,
      main.permanentFailureReason
    ),
    reason:
      main.availability === TranscriptAvailability.PermanentlyUnavailable
        ? main.permanentFailureReason
        : null,
  };
}

export function isPermanentlyUnrecoverableTranscript(
  row: Pick<SessionTranscript, "uploadStatus" | "permanentFailureReason">
): boolean {
  if (row.uploadStatus !== TranscriptUploadStatus.Skipped) {
    return false;
  }
  return (
    dispositionForTerminalSkipReason(
      normalizeSkipReason(row.permanentFailureReason)
    ) === TranscriptDisposition.FailedPermanent
  );
}
