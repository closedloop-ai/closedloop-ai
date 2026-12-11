import { GitHubClerkLinkClientFailureStage } from "@repo/api/src/types/github";
import { z } from "zod";

export const claimGitHubInstallationValidator = z.object({
  installationId: z.string().min(1, "Installation id is required"),
});

export const reportGitHubClerkLinkClientFailureValidator = z.object({
  apiErrorCode: z.string().min(1).max(200).optional(),
  apiErrorStatus: z.number().int().min(0).max(599).optional(),
  clerkErrorCode: z.string().min(1).max(200).optional(),
  stage: z
    .enum(GitHubClerkLinkClientFailureStage)
    .default(GitHubClerkLinkClientFailureStage.Threw),
});
