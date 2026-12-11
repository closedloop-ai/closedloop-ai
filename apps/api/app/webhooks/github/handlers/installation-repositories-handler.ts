import type {
  InstallationRepositoriesAddedEvent,
  InstallationRepositoriesRemovedEvent,
} from "@octokit/webhooks-types";
import { log } from "@repo/observability/log";
import { waitUntil } from "@vercel/functions";
import { NextResponse } from "next/server";
import { scheduleGitHubRepositoryEnrollment } from "@/app/integrations/github/issue-sync/schedule";
import { githubService } from "@/app/integrations/github/service";
import { reconcileOrgRepoSyncStatesBestEffort } from "@/lib/github/github-repo-sync-state";
import type { GitHubWebhookObservationContext } from "@/lib/github/github-webhook-observation";
import { toRepositoryInput } from "./installation-handler";

export async function handleInstallationRepositoriesAdded(
  event: InstallationRepositoriesAddedEvent,
  observation?: GitHubWebhookObservationContext
): Promise<void> {
  const { installation, repositories_added } = event;

  log.debug(
    "[handleInstallationRepositoriesAdded] Processing repositories added",
    {
      installationId: installation.id,
      repositoryCount: repositories_added.length,
    }
  );

  if (repositories_added.length === 0) {
    return;
  }

  const existingInstallation =
    await githubService.findInstallationByInstallationId(
      String(installation.id)
    );

  if (!existingInstallation) {
    log.warn("[handleInstallationRepositoriesAdded] Installation not found", {
      installationId: installation.id,
    });
    return;
  }

  const repositoryInputs = repositories_added.map((repo) =>
    toRepositoryInput(repo, installation.account.login, {
      observation,
    })
  );

  await githubService.addRepositories(
    existingInstallation.id,
    repositoryInputs
  );
  const organizationId = existingInstallation.organizationId;
  if (organizationId) {
    waitUntil(reconcileOrgRepoSyncStatesBestEffort(organizationId));
    scheduleGitHubRepositoryEnrollment(organizationId);
  }
}

export async function handleInstallationRepositoriesRemoved(
  event: InstallationRepositoriesRemovedEvent
): Promise<void> {
  const { installation, repositories_removed } = event;

  log.debug(
    "[handleInstallationRepositoriesRemoved] Processing repositories removed",
    {
      installationId: installation.id,
      repositoryCount: repositories_removed.length,
    }
  );

  if (repositories_removed.length === 0) {
    return;
  }

  const existingInstallation =
    await githubService.findInstallationByInstallationId(
      String(installation.id)
    );

  if (!existingInstallation) {
    log.warn("[handleInstallationRepositoriesRemoved] Installation not found", {
      installationId: installation.id,
    });
    return;
  }

  const githubRepoIds = repositories_removed.map((repo) => String(repo.id));
  await githubService.removeRepositories(
    existingInstallation.id,
    githubRepoIds
  );
  const organizationId = existingInstallation.organizationId;
  if (organizationId) {
    waitUntil(reconcileOrgRepoSyncStatesBestEffort(organizationId));
  }
}

export async function handleInstallationRepositories(
  event: {
    action: string;
  },
  observation?: GitHubWebhookObservationContext
): Promise<Response> {
  log.debug("[webhook/github] Received installation_repositories event", {
    action: event.action,
  });

  switch (event.action) {
    case "added":
      await handleInstallationRepositoriesAdded(
        event as unknown as InstallationRepositoriesAddedEvent,
        observation
      );
      return NextResponse.json({
        message: "Repositories added successfully",
        ok: true,
      });
    case "removed":
      await handleInstallationRepositoriesRemoved(
        event as unknown as InstallationRepositoriesRemovedEvent
      );
      return NextResponse.json({
        message: "Repositories removed successfully",
        ok: true,
      });
    default:
      return NextResponse.json({
        message: `Installation repositories action '${event.action}' acknowledged`,
        ok: true,
      });
  }
}
