import {
  type TranscriptAccessResponse,
  TranscriptAvailability,
} from "@repo/api/src/types/desktop-transcripts";

export const TRANSCRIPT_URL_REUSE_MARGIN_MS = 60 * 1000;

export const TRANSCRIPT_PENDING_REFETCH_INTERVAL_MS = 4000;

export const TRANSCRIPT_MISSING_REFETCH_MAX_INTERVAL_MS = 60 * 1000;

export const TRANSCRIPT_MISSING_REFETCH_CAP_MS = 5 * 60 * 1000;

const AMZ_DATE_PATTERN = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/;
const AMZ_EXPIRES_PATTERN = /^\d+$/;

export function signedUrlExpiresAtMs(url: string | null): number | null {
  if (!url) {
    return null;
  }
  let params: URLSearchParams;
  try {
    params = new URL(url).searchParams;
  } catch {
    return null;
  }
  const date = AMZ_DATE_PATTERN.exec(params.get("X-Amz-Date") ?? "");
  const expires = params.get("X-Amz-Expires") ?? "";
  if (!(date && AMZ_EXPIRES_PATTERN.test(expires))) {
    return null;
  }
  const [, year, month, day, hour, minute, second] = date.map(Number);
  const signedAtMs = Date.UTC(year, month - 1, day, hour, minute, second);
  const expiresAtMs = signedAtMs + Number(expires) * 1000;
  return Number.isFinite(expiresAtMs) ? expiresAtMs : null;
}

export function transcriptAccessStaleTimeMs(
  data: TranscriptAccessResponse | undefined,
  fileKey: string,
  fetchedAtMs: number
): number {
  const file = data?.files?.find((entry) => entry.fileKey === fileKey);
  const expiresAtMs = signedUrlExpiresAtMs(file?.url ?? null);
  if (expiresAtMs === null) {
    return 0;
  }
  return Math.max(
    0,
    expiresAtMs - TRANSCRIPT_URL_REUSE_MARGIN_MS - fetchedAtMs
  );
}

export const TranscriptPollState = {
  Missing: "missing",
  None: "none",
  Pending: "pending",
} as const;
export type TranscriptPollState =
  (typeof TranscriptPollState)[keyof typeof TranscriptPollState];

export function transcriptPollState(
  data: TranscriptAccessResponse | undefined
): TranscriptPollState {
  const files = data?.files ?? [];
  if (
    files.some(
      (file) => file.availability === TranscriptAvailability.UploadPending
    )
  ) {
    return TranscriptPollState.Pending;
  }
  if (
    files.some((file) => file.availability === TranscriptAvailability.Missing)
  ) {
    return TranscriptPollState.Missing;
  }
  return TranscriptPollState.None;
}

export function missingTranscriptRefetchIntervalMs(
  elapsedMs: number
): number | false {
  if (
    !Number.isFinite(elapsedMs) ||
    elapsedMs >= TRANSCRIPT_MISSING_REFETCH_CAP_MS
  ) {
    return false;
  }
  return Math.min(
    Math.max(TRANSCRIPT_PENDING_REFETCH_INTERVAL_MS, elapsedMs),
    TRANSCRIPT_MISSING_REFETCH_MAX_INTERVAL_MS
  );
}
