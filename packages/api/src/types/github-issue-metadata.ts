import { z } from "zod";
export const gitHubSyncQueuedSchema = z.object({
  accepted: z.literal(true),
  requestId: z.string().min(1),
});
export type GitHubSyncQueued = z.infer<typeof gitHubSyncQueuedSchema>;
export const gitHubIssueMetadataOptionsPageSchema = z
  .object({
    available: z.boolean(),
    items: z.array(z.record(z.string(), z.json())),
    nextPage: z.number().int().positive().optional(),
    reason: z.string().optional(),
  })
  .refine(
    (page) =>
      page.available ||
      (page.items.length === 0 && page.nextPage === undefined),
    { path: ["available"], message: "Unavailable options cannot claim a page" }
  );
export type GitHubIssueMetadataOptionsPage = z.infer<
  typeof gitHubIssueMetadataOptionsPageSchema
>;
