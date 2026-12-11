import { z } from "zod";

export const DOCUMENT_THREAD_REPLY_BODY_MAX_LENGTH = 10_000;

export type DocumentThreadReplyDraft = {
  body: string;
};

const documentThreadReplyDraftShape = {
  body: z.string().min(1).max(DOCUMENT_THREAD_REPLY_BODY_MAX_LENGTH),
} satisfies Record<keyof DocumentThreadReplyDraft, z.ZodTypeAny>;

export const documentThreadReplyDraftSchema: z.ZodType<DocumentThreadReplyDraft> =
  z.object(documentThreadReplyDraftShape);
