import { type ZodType, z } from "zod";
import { ChannelKind } from "./channels";

export const CommentSignalType = {
  ThreadCreated: "thread.created",
  ThreadUpdated: "thread.updated",
} as const;
export type CommentSignalType =
  (typeof CommentSignalType)[keyof typeof CommentSignalType];

export const commentThreadSignalDataSchema = z.object({
  threadId: z.uuid(),
  threadRevision: z.number().int().nonnegative(),
});
export type CommentThreadSignalData = z.infer<
  typeof commentThreadSignalDataSchema
>;

export const BranchSignalType = { Updated: "branch.updated" } as const;
export type BranchSignalType =
  (typeof BranchSignalType)[keyof typeof BranchSignalType];
export const branchSignalDataSchema = z.object({ branchId: z.uuid() });

export const DocumentVersionSignalType = {
  Published: "version.published",
} as const;
export type DocumentVersionSignalType =
  (typeof DocumentVersionSignalType)[keyof typeof DocumentVersionSignalType];

export const documentVersionSignalDataSchema = z.object({
  version: z.number().int().positive(),
});
export type DocumentVersionSignalData = z.infer<
  typeof documentVersionSignalDataSchema
>;

export const InboxSignalType = { Changed: "inbox.changed" } as const;
export type InboxSignalType =
  (typeof InboxSignalType)[keyof typeof InboxSignalType];

export const InboxChangeKind = {
  Created: "created",
  Revived: "revived",
  State: "state",
} as const;
export type InboxChangeKind =
  (typeof InboxChangeKind)[keyof typeof InboxChangeKind];

export const inboxSignalDataSchema = z
  .object({
    notificationId: z.uuid(),
    change: z.enum(InboxChangeKind),
  })
  .passthrough()
  .superRefine(rejectInboxContentFields)
  .transform(({ notificationId, change }) => ({ notificationId, change }));
export type InboxSignalData = z.infer<typeof inboxSignalDataSchema>;

export const SignalTypes = {
  [ChannelKind.Branches]: {
    [BranchSignalType.Updated]: branchSignalDataSchema,
  } satisfies Record<BranchSignalType, ZodType>,
  [ChannelKind.Comments]: {
    [CommentSignalType.ThreadCreated]: commentThreadSignalDataSchema,
    [CommentSignalType.ThreadUpdated]: commentThreadSignalDataSchema,
  } satisfies Record<CommentSignalType, ZodType>,
  [ChannelKind.Document]: {},
  [ChannelKind.Notifications]: {
    [InboxSignalType.Changed]: inboxSignalDataSchema,
  } satisfies Record<InboxSignalType, ZodType>,
  [ChannelKind.DocumentVersions]: {
    [DocumentVersionSignalType.Published]: documentVersionSignalDataSchema,
  } satisfies Record<DocumentVersionSignalType, ZodType>,
} as const satisfies Readonly<
  Record<ChannelKind, Readonly<Record<string, ZodType>>>
>;

function rejectInboxContentFields(
  data: Record<string, unknown>,
  context: z.RefinementCtx
) {
  for (const field of INBOX_CONTENT_FIELDS) {
    if (field in data) {
      context.addIssue({
        code: "custom",
        message: "Inbox refetch hints must not carry notification content",
        path: [field],
      });
    }
  }
}

const INBOX_CONTENT_FIELDS = ["snippet", "title", "message", "payload"];
