import {
  GitHubDataConnectionSource,
  GitHubInstallationStatus,
  type GitHubIntegrationStatus,
  GitHubOAuthRequiredReason,
} from "@repo/api/src/types/github";
import { z } from "zod";
import {
  fetchSessionJson,
  type SessionFetchOptions,
} from "../util/api-response-utils.js";

export type DesktopGitHubIntegrationStatusFetchOptions = SessionFetchOptions;

const gitHubInstallationInfoSchema = z
  .object({
    id: z.string(),
    installationId: z.string(),
    accountLogin: z.string(),
    accountType: z.string(),
    status: z.enum(GitHubInstallationStatus),
    repositorySelection: z.string().nullable(),
    repositoryCount: z.number(),
    claimedAt: z.string().nullable(),
    createdAt: z.string(),
  })
  .passthrough();
const gitHubDataConnectionStatusSchema = z
  .object({
    connected: z.boolean(),
    sources: z.array(z.enum(GitHubDataConnectionSource)),
    oauthRequiredReasons: z.array(z.enum(GitHubOAuthRequiredReason)),
  })
  .passthrough();
const gitHubIntegrationStatusSchema = z.discriminatedUnion("connected", [
  z
    .object({
      connected: z.literal(true),
      installation: gitHubInstallationInfoSchema,
      githubDataConnection: gitHubDataConnectionStatusSchema.optional(),
    })
    .passthrough(),
  z
    .object({
      connected: z.literal(false),
      githubDataConnection: gitHubDataConnectionStatusSchema.optional(),
    })
    .passthrough(),
]);

export function fetchGitHubIntegrationStatus(
  options: DesktopGitHubIntegrationStatusFetchOptions
): Promise<GitHubIntegrationStatus | null> {
  return fetchSessionJson(
    options,
    "/integrations/github",
    gitHubIntegrationStatusSchema
  );
}
