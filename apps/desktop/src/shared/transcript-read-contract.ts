export const TRANSCRIPT_PREPARE_CHANNEL = "desktop:transcript:prepare";

export const TRANSCRIPT_CANCEL_CHANNEL = "desktop:transcript:cancel";

export type TranscriptCancelRequest = {
  requestId: string;
};

export type TranscriptPrepareRequest = {
  sessionId: string;
  requestId?: string;
  externalSessionId?: string;
  fileKey: string;
  maxAutoLoadBytes?: number;
  allowOversized?: boolean;
  restoreLocalUrl?: string;
};

export type TranscriptPrepareSource = "cloud" | "local";

export type TranscriptPrepareResult =
  | { kind: "ready"; url: string; source: TranscriptPrepareSource }
  | {
      kind: "oversized";
      byteSize: number;
      source: TranscriptPrepareSource;
    }
  | { kind: "error"; message: string };

export const TRANSCRIPT_FORCE_ARCHIVE_CHANNEL =
  "desktop:transcript:force-archive";

export type TranscriptForceArchiveRequest = {
  externalSessionId: string;
  fileKey: string;
};

export type { TranscriptForceArchiveResult } from "@repo/api/src/types/desktop-transcripts";

export const TRANSCRIPT_SAVE_CHANNEL = "desktop:transcript:save";

export type TranscriptSaveRequest = { url: string };
export const TranscriptSaveResult = {
  Finished: "finished",
  CacheMiss: "cache-miss",
} as const;
export type TranscriptSaveResult =
  (typeof TranscriptSaveResult)[keyof typeof TranscriptSaveResult];
