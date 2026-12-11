import type { IpcMainInvokeEvent, WebContents } from "electron";
import { z } from "zod";
import {
  TRANSCRIPT_FORCE_ARCHIVE_CHANNEL,
  type TranscriptForceArchiveRequest,
  type TranscriptForceArchiveResult,
} from "../../shared/transcript-read-contract.js";

const transcriptForceArchiveRequestShape = {
  externalSessionId: z.string().min(1),
  fileKey: z.string().min(1),
} satisfies Record<keyof TranscriptForceArchiveRequest, z.ZodTypeAny>;

const transcriptForceArchiveRequestSchema: z.ZodType<TranscriptForceArchiveRequest> =
  z.object(transcriptForceArchiveRequestShape).strict();

export type TranscriptForceArchiveDeps = {
  isTrustedSender: (sender: WebContents) => boolean;
  forceSyncOversized:
    | ((
        externalSessionId: string,
        fileKey: string
      ) => Promise<TranscriptForceArchiveResult>)
    | null;
};

type IpcMainLike = {
  handle: (
    channel: typeof TRANSCRIPT_FORCE_ARCHIVE_CHANNEL,
    listener: (
      event: IpcMainInvokeEvent,
      request: unknown
    ) => Promise<TranscriptForceArchiveResult>
  ) => void;
};

async function forceArchive(
  deps: TranscriptForceArchiveDeps,
  rawRequest: unknown
): Promise<TranscriptForceArchiveResult> {
  const parsed = transcriptForceArchiveRequestSchema.safeParse(rawRequest);
  if (!parsed.success) {
    return { kind: "failed", reason: "Malformed force-archive request." };
  }
  if (!deps.forceSyncOversized) {
    return { kind: "unavailable" };
  }
  return await deps.forceSyncOversized(
    parsed.data.externalSessionId,
    parsed.data.fileKey
  );
}

export function registerTranscriptForceArchiveIpcHandler(
  ipcMain: IpcMainLike,
  deps: TranscriptForceArchiveDeps
): void {
  ipcMain.handle(
    TRANSCRIPT_FORCE_ARCHIVE_CHANNEL,
    (event, request): Promise<TranscriptForceArchiveResult> => {
      if (!deps.isTrustedSender(event.sender)) {
        throw new Error("untrusted sender");
      }
      return forceArchive(deps, request);
    }
  );
}
