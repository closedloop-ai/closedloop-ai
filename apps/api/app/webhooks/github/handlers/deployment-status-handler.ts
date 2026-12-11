import type { DeploymentStatusEvent } from "@octokit/webhooks-types";
import {
  ARTIFACT_LINK_ORIGIN_METADATA_KEY,
  ArtifactLinkOrigin,
  LinkType,
} from "@repo/api/src/types/artifact";
import { withDb } from "@repo/database";
import { log } from "@repo/observability/log";
import { NextResponse } from "next/server";
import { stampArtifactLinkOrigin } from "@/app/artifact-links/link-origin-stamp";
import { nextProducesLinkSortOrder } from "@/app/artifact-links/produces-link-sort-order";
import {
  deploymentService,
  recordDeploymentTxOptions,
} from "@/app/deployments/deployment-service";
import type { GitHubWebhookObservationContext } from "@/lib/github/github-webhook-observation";
import {
  GitHubBranchActivityEventName,
  persistGitHubBranchActivity,
} from "./branch-activity-producer";
import { activeInstallationRepositoryWhere } from "./installation-repository-scope";

export async function handleDeploymentStatus(
  event: DeploymentStatusEvent,
  observationContext?: GitHubWebhookObservationContext
): Promise<Response> {
  const { deployment, deployment_status: status } = event;
  const environmentUrl = status.environment_url;
  const ref = deployment.ref;
  const sha = deployment.sha;
  const state = status.state;
  const deliveryInstallationId = event.installation?.id;

  log.debug("[handleDeploymentStatus] Processing deployment_status event", {
    state,
    environment: deployment.environment,
    ref,
    sha,
    environmentUrl: environmentUrl || "(empty)",
    repositoryFullName: event.repository.full_name,
    installationId: deliveryInstallationId,
  });

  const { branch, repo } = await withDb(async (db) => {
    const foundRepo = await db.gitHubInstallationRepository.findFirst({
      where: activeInstallationRepositoryWhere({
        githubRepoId: String(event.repository.id),
        fullName: event.repository.full_name,
        installationId:
          deliveryInstallationId === undefined
            ? undefined
            : String(deliveryInstallationId),
      }),
      select: { id: true, installation: { select: { organizationId: true } } },
    });

    if (!foundRepo) {
      return { repo: null, branch: null };
    }

    const foundBranchDetails = await db.branchDetail.findMany({
      where: {
        repositoryId: foundRepo.id,
        branchName: ref,
      },
      select: {
        artifactId: true,
        branchName: true,
        headSha: true,
        artifact: {
          select: {
            organizationId: true,
            projectId: true,
          },
        },
      },
      orderBy: [{ createdAt: "asc" }, { artifactId: "asc" }],
      take: 2,
    });
    const foundBranchDetail =
      foundBranchDetails.length === 1 ? foundBranchDetails[0] : null;

    if (!foundBranchDetail) {
      return { repo: foundRepo, branch: null };
    }

    const foundBranch = {
      id: foundBranchDetail.artifactId,
      branchName: foundBranchDetail.branchName,
      headSha: foundBranchDetail.headSha,
      organizationId: foundBranchDetail.artifact.organizationId,
      projectId: foundBranchDetail.artifact.projectId,
    };

    return { repo: foundRepo, branch: foundBranch };
  });

  if (!repo) {
    log.debug(
      "[handleDeploymentStatus] Repository not registered in Closedloop",
      {
        githubRepoId: event.repository.id,
        installationId: deliveryInstallationId,
      }
    );
    return NextResponse.json({
      message: "Repository not tracked",
      ok: true,
    });
  }

  await persistGitHubBranchActivity({
    eventName: GitHubBranchActivityEventName.DeploymentStatus,
    deliveryId: observationContext?.deliveryId,
    payload: event,
    attribution:
      deliveryInstallationId !== undefined &&
      branch &&
      repo.installation.organizationId === branch.organizationId
        ? {
            organizationId: branch.organizationId,
            branchArtifactId: branch.id,
          }
        : undefined,
  });

  if (state !== "success" || !environmentUrl) {
    log.debug(
      "[handleDeploymentStatus] Skipping non-success or empty-URL deployment",
      { state, environmentUrl: environmentUrl || "(empty)" }
    );
    return NextResponse.json({
      message: `Ignoring deployment_status: state=${state}`,
      ok: true,
    });
  }

  const branchHeadMatchesDeployment =
    branch !== null &&
    (!sha || branch.headSha === null || branch.headSha === sha);

  if (!(branch && branchHeadMatchesDeployment)) {
    log.debug(
      "[handleDeploymentStatus] No branch artifact found for deployment ref",
      {
        ref,
        sha,
        branchHeadSha: branch?.headSha ?? null,
        production: deployment.production_environment,
      }
    );
    return NextResponse.json({
      message: "No matching branch for this deployment",
      ok: true,
    });
  }

  const projectId = branch.projectId;
  const branchRef = branch.branchName;
  const title = `${branchRef} deployed to ${deployment.environment}`;

  const created = await withDb.tx(async (tx) => {
    const recorded = await deploymentService.recordDeployment({
      organizationId: branch.organizationId,
      projectId,
      environment: deployment.environment,
      ref: branchRef,
      sha,
      state,
      externalUrl: environmentUrl,
      githubStatusUrl: status.url,
      githubDeploymentUrl: status.deployment_url,
      transient: deployment.transient_environment,
      production: deployment.production_environment,
      branchArtifactId: branch.id,
      title,
    });
    if (!recorded.ok) {
      return null;
    }
    const deploymentArtifact = recorded.value;

    const existingLink = await tx.artifactLink.findFirst({
      where: {
        organizationId: branch.organizationId,
        sourceId: branch.id,
        targetId: deploymentArtifact.id,
        linkType: LinkType.Produces,
      },
      select: { id: true },
    });
    if (existingLink) {
      await stampArtifactLinkOrigin(
        tx,
        branch.organizationId,
        existingLink.id,
        ArtifactLinkOrigin.GithubDeployment
      );
    } else {
      const sortOrder = await nextProducesLinkSortOrder(
        tx,
        branch.organizationId,
        branch.id
      );
      await tx.artifactLink.create({
        data: {
          organizationId: branch.organizationId,
          sourceId: branch.id,
          targetId: deploymentArtifact.id,
          linkType: LinkType.Produces,
          sortOrder,
          metadata: {
            [ARTIFACT_LINK_ORIGIN_METADATA_KEY]:
              ArtifactLinkOrigin.GithubDeployment,
          },
        },
        select: { id: true },
      });
    }

    return deploymentArtifact;
  }, recordDeploymentTxOptions);

  if (!created) {
    log.warn(
      "[handleDeploymentStatus] Skipped deployment record for unparented branch",
      { ref, sha, branchArtifactId: branch.id }
    );
    return NextResponse.json({
      message: "Deployment skipped: branch artifact has no project",
      ok: true,
    });
  }

  log.debug("[handleDeploymentStatus] Created preview deployment record", {
    externalLinkId: created.id,
    environmentUrl,
    title,
  });

  return NextResponse.json({
    message: "Deployment status processed",
    ok: true,
  });
}
