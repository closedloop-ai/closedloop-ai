import { z } from "zod";

const replySchema = z.looseObject({
  level: z.string(),
  organizationId: z.string().nullable(),
});

export type CommittedSyncConsentReply = {
  level: string;
  organizationId: string | null;
};

export function committedSyncConsentReply(
  reply: unknown
): CommittedSyncConsentReply | null {
  const parsed = replySchema.safeParse(reply);
  if (!parsed.success) {
    return null;
  }
  return {
    level: parsed.data.level,
    organizationId: parsed.data.organizationId,
  };
}
