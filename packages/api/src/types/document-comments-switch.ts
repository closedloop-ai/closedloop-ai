import { z } from "zod";

export const DOCUMENT_COMMENTS_SWITCH_PATH = "/comments/document-switch";

export const documentCommentsSwitchResponseSchema = z.object({
  unified: z.boolean(),
});

export type DocumentCommentsSwitchResponse = z.infer<
  typeof documentCommentsSwitchResponseSchema
>;
