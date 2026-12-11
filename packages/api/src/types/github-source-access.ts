import { z } from "zod";

export const GITHUB_SOURCE_ACCESS_BATCH_MAX = 500;
export const githubSourceAccessRequestSchema = z.strictObject({
  artifactIds: z.array(z.uuid()).min(1).max(GITHUB_SOURCE_ACCESS_BATCH_MAX),
});
export type GitHubSourceAccessRequest = z.infer<
  typeof githubSourceAccessRequestSchema
>;

export const githubSourceAccessDecisionSchema = z.object({
  restrictedArtifactIds: z.array(z.uuid()).max(GITHUB_SOURCE_ACCESS_BATCH_MAX),
});
export type GitHubSourceAccessDecision = z.infer<
  typeof githubSourceAccessDecisionSchema
>;
