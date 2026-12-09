import { z } from "zod";

export const DocSyncTokenErrorCode = {
  NotConfigured: "doc_sync_not_configured",
  InvalidRoom: "invalid_room",
  DocumentNotFound: "document_not_found",
} as const;
export type DocSyncTokenErrorCode =
  (typeof DocSyncTokenErrorCode)[keyof typeof DocSyncTokenErrorCode];

export const DOC_SYNC_TOKEN_ISSUED_EVENT = "doc_sync.token.issued";

export const docSyncTokenRequestSchema = z.object({
  room: z.string().min(1),
});
