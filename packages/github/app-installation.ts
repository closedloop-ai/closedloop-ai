import "server-only";
import { createAppAuth } from "@octokit/auth-app";
import { Octokit } from "@octokit/rest";
import { log } from "@repo/observability/log";
import { z } from "zod";
import { boundedFetch } from "./bounded-fetch";
import { extractGitHubErrorStatus } from "./error-status";
import { keys } from "./keys";

export const GitHubAppInstallationLookupStatus = {
  Found: "found",
  NotFound: "not_found",
  Unsupported: "unsupported",
  Error: "error",
} as const;
export type GitHubAppInstallationLookupStatus =
  (typeof GitHubAppInstallationLookupStatus)[keyof typeof GitHubAppInstallationLookupStatus];

export type GitHubAppInstallation = {
  id: number;
  account: { id: number; login: string; type: string };
  permissions: Record<string, unknown>;
  events: string[];
  repositorySelection: string | null;
};

export type GitHubAppInstallationLookup =
  | {
      status: typeof GitHubAppInstallationLookupStatus.Found;
      installation: GitHubAppInstallation;
    }
  | {
      status: Exclude<
        GitHubAppInstallationLookupStatus,
        typeof GitHubAppInstallationLookupStatus.Found
      >;
    };

const appInstallationSchema = z.object({
  id: z.number().int().positive(),
  account: z.record(z.string(), z.unknown()).nullable(),
  permissions: z.record(z.string(), z.unknown()).optional(),
  events: z.array(z.string()).optional(),
  repository_selection: z.string().optional(),
});

const claimableAccountSchema = z.object({
  id: z.number(),
  login: z.string().min(1),
  type: z.string().min(1),
});

type FetchAppInstallation = (installationId: number) => Promise<unknown>;

export async function getAppInstallation(
  installationId: string,
  deps: { fetchInstallation?: FetchAppInstallation } = {}
): Promise<GitHubAppInstallationLookup> {
  const numericId = Number.parseInt(installationId, 10);
  if (!Number.isInteger(numericId) || numericId <= 0) {
    log.warn("[github/app] Non-numeric installation id in lookup", {
      installationId,
    });
    return { status: GitHubAppInstallationLookupStatus.NotFound };
  }
  const fetchInstallation =
    deps.fetchInstallation ?? fetchAppInstallationFromGitHub;
  let data: unknown;
  try {
    data = await fetchInstallation(numericId);
  } catch (error) {
    if (extractGitHubErrorStatus(error) === 404) {
      return { status: GitHubAppInstallationLookupStatus.NotFound };
    }
    log.error("[github/app] Failed to fetch installation", {
      installationId,
      error: error instanceof Error ? error.message : "Unknown error",
    });
    return { status: GitHubAppInstallationLookupStatus.Error };
  }
  const parsed = appInstallationSchema.safeParse(data);
  if (!parsed.success) {
    log.error("[github/app] Installation payload failed schema parse", {
      installationId,
      issues: parsed.error.issues,
    });
    return { status: GitHubAppInstallationLookupStatus.Error };
  }
  const account = parsed.data.account
    ? claimableAccountSchema.safeParse(parsed.data.account)
    : null;
  if (!account?.success) {
    log.warn("[github/app] Installation has no claimable account", {
      installationId,
      accountKeys: parsed.data.account ? Object.keys(parsed.data.account) : [],
    });
    return { status: GitHubAppInstallationLookupStatus.Unsupported };
  }
  return {
    status: GitHubAppInstallationLookupStatus.Found,
    installation: {
      id: parsed.data.id,
      account: account.data,
      permissions: parsed.data.permissions ?? {},
      events: parsed.data.events ?? [],
      repositorySelection: parsed.data.repository_selection ?? null,
    },
  };
}

async function fetchAppInstallationFromGitHub(
  installationId: number
): Promise<unknown> {
  const config = keys();
  const appOctokit = new Octokit({
    authStrategy: createAppAuth,
    auth: {
      appId: config.GITHUB_APP_ID,
      privateKey: config.GITHUB_APP_PRIVATE_KEY,
    },
    request: { fetch: boundedFetch },
  });
  const { data } = await appOctokit.apps.getInstallation({
    installation_id: installationId,
  });
  return data;
}
