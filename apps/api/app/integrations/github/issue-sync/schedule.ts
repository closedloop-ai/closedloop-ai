import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { waitUntil } from "@vercel/functions";

export type GitHubIssueSyncRuntime = {
  drain(organizationId: string): Promise<unknown>;
  enrollRepositories(organizationId: string): Promise<boolean>;
};

export const GITHUB_ISSUE_SYNC_RUNTIME_UNREGISTERED_EVENT =
  "github_issue_sync_runtime_unregistered" as const;

export function setGitHubIssueSyncRuntime(runtime: GitHubIssueSyncRuntime) {
  runtimeSlot().runtime = runtime;
}

export function scheduleGitHubIssueSync(organizationId: string) {
  const runtime = registeredRuntime(organizationId);
  if (!runtime) {
    return;
  }
  waitUntil(
    Promise.resolve()
      .then(() => runtime.drain(organizationId))
      .catch((error: unknown) => {
        log.error(
          "[github-issue-sync] Immediate drain failed; durable retry retained",
          { organizationId, error: parseError(error) }
        );
      })
  );
}

export function scheduleGitHubRepositoryEnrollment(organizationId: string) {
  const runtime = registeredRuntime(organizationId);
  if (!runtime) {
    return;
  }
  waitUntil(
    Promise.resolve()
      .then(async () => {
        const enabled = await runtime.enrollRepositories(organizationId);
        return enabled ? runtime.drain(organizationId) : undefined;
      })
      .catch((error: unknown) => {
        log.error(
          "[github-issue-sync] Repository enrollment failed; recovery retained",
          { organizationId, error: parseError(error) }
        );
      })
  );
}

function registeredRuntime(organizationId: string) {
  const { runtime } = runtimeSlot();
  if (!runtime) {
    log.warn(GITHUB_ISSUE_SYNC_RUNTIME_UNREGISTERED_EVENT, {
      level: "warn",
      status: "warn",
      organizationId,
    });
  }
  return runtime;
}

const GITHUB_ISSUE_SYNC_RUNTIME_SLOT = Symbol.for(
  "closedloop.api.githubIssueSyncRuntime"
);

type RuntimeGlobal = typeof globalThis & {
  [GITHUB_ISSUE_SYNC_RUNTIME_SLOT]?: { runtime?: GitHubIssueSyncRuntime };
};

function runtimeSlot(): { runtime?: GitHubIssueSyncRuntime } {
  const slot = globalThis as RuntimeGlobal;
  slot[GITHUB_ISSUE_SYNC_RUNTIME_SLOT] ??= {};
  return slot[GITHUB_ISSUE_SYNC_RUNTIME_SLOT];
}
