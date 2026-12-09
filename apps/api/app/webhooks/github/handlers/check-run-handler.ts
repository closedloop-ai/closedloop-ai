import type { CheckRunEvent } from "@octokit/webhooks-types";
import { LinkType } from "@repo/api/src/types/artifact";
import { StatusCheckRollupFailureReason } from "@repo/api/src/types/github";
import {
  GitHubFetchTrigger,
  GitHubSyncResultReason,
} from "@repo/api/src/types/github-read-model";
import { ArtifactType, GitHubInstallationStatus, withDb } from "@repo/database";
import {
  GitHubProviderResultStatus,
  queryStatusCheckRollupWithProviderResult,
} from "@repo/github";
import { log } from "@repo/observability/log";
import { NextResponse } from "next/server";
import { scheduleCheckRunRetry } from "@/lib/branch-status-check-retry";
import { persistBranchStatusChecksFromRollup } from "@/lib/branch-status-checks";
import type { GitHubWebhookObservationContext } from "@/lib/github/github-webhook-observation";
import { readWithInstallationClient } from "@/lib/github/installation-client";
import { graphqlFetchProvenance } from "@/lib/github-fetch-provenance";
import {
  GitHubBranchActivityEventName,
  persistGitHubBranchActivity,
} from "./branch-activity-producer";

export async function handleCheckRun(
  event: CheckRunEvent,
  observationContext?: GitHubWebhookObservationContext
): Promise<Response> {
  if (event.action !== "completed") {
    logCheckRunTerminalEvent(event, {
      action: event.action,
      outcome: "ignored_action",
    });
    return NextResponse.json({
      message: `Ignoring check_run action: ${event.action}`,
      ok: true,
    });
  }

  const installationId = event.installation?.id;
  if (!installationId) {
    log.warn("[handleCheckRun] Missing installation on event", {
      checkRunId: event.check_run.id,
      repositoryFullName: event.repository.full_name,
    });
    return NextResponse.json(
      { message: "Missing installation", ok: false },
      { status: 400 }
    );
  }

  const headSha = event.check_run.head_sha;
  const headBranch = event.check_run.check_suite?.head_branch ?? null;

  const { repo, branch } = await withDb(async (db) => {
    const foundRepo = await db.gitHubInstallationRepository.findFirst({
      where: {
        githubRepoId: String(event.repository.id),
        fullName: event.repository.full_name,
        removedAt: null,
        installation: {
          installationId: String(installationId),
          status: GitHubInstallationStatus.ACTIVE,
        },
      },
      select: {
        id: true,
        owner: true,
        name: true,
      },
    });

    if (!foundRepo) {
      return { repo: null, branch: null };
    }

    const branchDetailSelect = {
      artifactId: true,
      checksStatus: true,
      headSha: true,
      currentPullRequestDetailId: true,
      artifact: {
        select: {
          name: true,
          externalUrl: true,
          organizationId: true,
          targetLinks: {
            where: {
              linkType: LinkType.Produces,
              source: { type: ArtifactType.DOCUMENT },
            },
            select: {
              source: { select: { id: true, slug: true } },
            },
            orderBy: { createdAt: "asc" as const },
            take: 1,
          },
        },
      },
    };

    const foundByBranchName = headBranch
      ? await db.branchDetail.findMany({
          where: {
            repositoryId: foundRepo.id,
            branchName: headBranch,
          },
          select: branchDetailSelect,
          orderBy: [{ createdAt: "asc" }, { artifactId: "asc" }],
          take: 2,
        })
      : [];
    const foundByHeadSha =
      foundByBranchName.length > 0
        ? []
        : await db.branchDetail.findMany({
            where: {
              repositoryId: foundRepo.id,
              headSha,
            },
            select: branchDetailSelect,
            orderBy: [{ createdAt: "asc" }, { artifactId: "asc" }],
            take: 2,
          });
    const foundBranchDetailCandidates =
      foundByBranchName.length > 0 ? foundByBranchName : foundByHeadSha;
    const foundBranchDetail =
      foundBranchDetailCandidates.length === 1
        ? foundBranchDetailCandidates[0]
        : null;

    const linkedDoc =
      foundBranchDetail?.artifact.targetLinks[0]?.source ?? null;
    const foundBranch = foundBranchDetail
      ? {
          id: foundBranchDetail.artifactId,
          repositoryId: foundRepo.id,
          title: foundBranchDetail.artifact.name,
          htmlUrl: foundBranchDetail.artifact.externalUrl ?? "",
          checksStatus: foundBranchDetail.checksStatus,
          headSha: foundBranchDetail.headSha,
          currentPullRequestDetailId:
            foundBranchDetail.currentPullRequestDetailId,
          organizationId: foundBranchDetail.artifact.organizationId,
          documentId: linkedDoc?.id ?? null,
          document: linkedDoc ? { slug: linkedDoc.slug ?? "" } : null,
        }
      : null;

    return { repo: foundRepo, branch: foundBranch };
  });

  if (!repo) {
    logCheckRunTerminalEvent(event, {
      githubRepoId: event.repository.id,
      installationId,
      outcome: "repo_not_registered",
    });
    return NextResponse.json({ message: "Repository not tracked", ok: true });
  }

  if (!branch) {
    logCheckRunTerminalEvent(event, {
      installationId,
      outcome: "no_branch_artifact",
      repositoryId: repo.id,
    });
    return NextResponse.json({
      message: "No matching branch for this commit",
      ok: true,
    });
  }

  const rollupResult = await readWithInstallationClient(
    String(installationId),
    (octokit) =>
      queryStatusCheckRollupWithProviderResult(
        octokit,
        repo.owner,
        repo.name,
        headSha
      )
  );
  const rollup =
    rollupResult.status === GitHubProviderResultStatus.Success
      ? rollupResult.value
      : {
          ok: false as const,
          reason:
            rollupResult.status === GitHubProviderResultStatus.ProviderRateLimit
              ? StatusCheckRollupFailureReason.RateLimited
              : StatusCheckRollupFailureReason.GraphqlError,
        };
  const retryAfterSeconds =
    rollupResult.status === GitHubProviderResultStatus.ProviderRateLimit
      ? rollupResult.retryAfterSeconds
      : null;

  const persistResult = await withDb.tx(async (tx) => {
    const result = await persistBranchStatusChecksFromRollup(tx, {
      branchArtifactId: branch.id,
      organizationId: branch.organizationId,
      headSha,
      rollup,
      fetchProvenance: graphqlFetchProvenance({
        resultReason: rollup.ok
          ? GitHubSyncResultReason.Success
          : GitHubSyncResultReason.ProviderUnavailable,
        trigger: GitHubFetchTrigger.Webhook,
      }),
    });
    if (
      !rollup.ok &&
      rollup.reason === StatusCheckRollupFailureReason.RateLimited
    ) {
      await scheduleCheckRunRetry(
        tx,
        {
          branchArtifactId: branch.id,
          organizationId: branch.organizationId,
          repositoryId: branch.repositoryId,
          headSha,
          resourceId: String(event.check_run.id),
          idempotencyKey: buildCheckRunRetryIdempotencyKey(event),
        },
        rollup.reason,
        new Date(),
        retryAfterSeconds
      );
    }
    await persistGitHubBranchActivity({
      eventName: GitHubBranchActivityEventName.CheckRun,
      deliveryId: observationContext?.deliveryId,
      payload: event,
      attribution: {
        organizationId: branch.organizationId,
        branchArtifactId: branch.id,
      },
    });
    return result;
  });

  if (persistResult.status === "skipped") {
    logCheckRunTerminalEvent(event, {
      branchArtifactId: branch.id,
      installationId,
      outcome: "stale_branch",
      reason: persistResult.reason,
      repositoryId: branch.repositoryId,
    });
    return NextResponse.json({ message: "Stale branch skipped", ok: true });
  }

  logCheckRunTerminalEvent(
    event,
    {
      branchArtifactId: branch.id,
      checksStatusChanged: persistResult.checksStatusChanged,
      installationId,
      newStatus: persistResult.nextChecksStatus,
      outcome: persistResult.checksStatusChanged
        ? "processed_checks_changed"
        : "processed",
      previousStatus: persistResult.previousChecksStatus,
      providerStatus: rollupResult.status,
      repositoryId: branch.repositoryId,
      retryAfterSeconds,
    },
    rollup.ok
  );

  return NextResponse.json({
    message: "Event processed successfully",
    ok: true,
  });
}

function buildCheckRunRetryIdempotencyKey(event: CheckRunEvent): string {
  return [
    event.repository.id,
    event.check_run.id,
    event.check_run.head_sha,
    event.check_run.completed_at ?? event.action,
  ].join(":");
}

function logCheckRunTerminalEvent(
  event: CheckRunEvent,
  metadata: Record<string, unknown>,
  routineSuccess = false
): void {
  const fields = {
    action: event.action,
    check_run_name: event.check_run.name,
    checkRunId: event.check_run.id,
    conclusion: event.check_run.conclusion,
    eventType: "check_run",
    head_branch: event.check_run.check_suite?.head_branch ?? null,
    headSha: event.check_run.head_sha,
    provider: "github",
    repositoryFullName: event.repository.full_name,
    repositoryGithubId: event.repository.id,
    ...metadata,
  };
  if (routineSuccess) {
    log.debug("[handleCheckRun] Completed check_run webhook handling", fields);
    return;
  }
  log.info("[handleCheckRun] Completed check_run webhook handling", fields);
}
