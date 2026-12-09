import { z } from "zod";
import { gitHubIssueSyncStateSchema } from "./github-issue-sync.ts";
export const gitHubProjectSourceValueSchema = z.object({
  fieldId: z.string().min(1),
  customFieldId: z.uuid().optional(),
  providerMetadata: z.record(z.string(), z.json()),
});
export const gitHubProjectSourceItemSchema = z.object({
  itemId: z.string().min(1),
  artifactId: z.uuid().optional(),
  artifactSlug: z.string().optional(),
  providerMetadata: z.record(z.string(), z.json()),
  values: z.array(gitHubProjectSourceValueSchema),
});
export const gitHubProjectSourceItemsPageSchema = z
  .object({
    state: gitHubIssueSyncStateSchema.optional(),
    items: z.array(gitHubProjectSourceItemSchema),
    hasMore: z.boolean(),
    nextItemId: z.string().min(1).optional(),
  })
  .refine((page) => !page.hasMore || Boolean(page.nextItemId));
export type GitHubProjectSourceItemsPage = z.infer<
  typeof gitHubProjectSourceItemsPageSchema
>;

export const gitHubProjectIssueCandidatesPageSchema = z
  .object({
    items: z.array(
      z.object({
        artifactId: z.uuid(),
        slug: z.string().optional(),
        title: z.string(),
        status: z.string().optional(),
        alreadyMember: z.boolean(),
      })
    ),
    hasMore: z.boolean(),
    nextCursor: z.uuid().optional(),
  })
  .refine((page) => !page.hasMore || Boolean(page.nextCursor));
export type GitHubProjectIssueCandidatesPage = z.infer<
  typeof gitHubProjectIssueCandidatesPageSchema
>;
