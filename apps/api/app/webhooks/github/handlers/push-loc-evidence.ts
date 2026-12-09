import type { PushEvent } from "@octokit/webhooks-types";
import {
  compareBranchFileChangesWithProviderResult,
  type GitHubChangedFile,
  GitHubProviderResultStatus,
} from "@repo/github";
import { log } from "@repo/observability/log";
import { isGitHubZeroSha } from "@/app/branches/branch-state-transitions";
import { readWithInstallationClient } from "@/lib/github/installation-client";
import { isStorableInt4Count } from "@/lib/int4-column-bounds";
import {
  GitHubBranchActivityEventName,
  persistGitHubBranchActivity,
} from "./branch-activity-producer";

export async function capturePushBranchActivity(input: {
  branchArtifactId: string;
  deliveryId: string | undefined;
  event: PushEvent;
  installationId: string;
  organizationId: string;
}): Promise<void> {
  try {
    const compare =
      input.event.commits.length === 0
        ? UNMEASURED_PUSH_COMPARE
        : await resolvePushCompare({
            afterSha: input.event.after,
            baseRef: isGitHubZeroSha(input.event.before)
              ? input.event.repository.default_branch
              : input.event.before,
            installationId: input.installationId,
            owner: input.event.repository.owner.login,
            repo: input.event.repository.name,
          });
    await persistGitHubBranchActivity({
      attribution: {
        branchArtifactId: input.branchArtifactId,
        organizationId: input.organizationId,
      },
      deliveryId: input.deliveryId,
      eventName: GitHubBranchActivityEventName.Push,
      payload: input.event,
      pushBaseSha: compare.baseSha,
      pushLineDelta: compare.lineDelta,
    });
  } catch (error) {
    log.warn("[capturePushBranchActivity] Push activity capture failed", {
      branchArtifactId: input.branchArtifactId,
      error: error instanceof Error ? error.message : String(error),
      organizationId: input.organizationId,
    });
  }
}

type PushLineDelta = { linesAdded: number; linesRemoved: number };

type PushCompare = {
  baseSha: string | undefined;
  lineDelta: PushLineDelta | null;
};

const UNMEASURED_PUSH_COMPARE: PushCompare = {
  baseSha: undefined,
  lineDelta: null,
};

async function resolvePushCompare(input: {
  afterSha: string;
  baseRef: string;
  installationId: string;
  owner: string;
  repo: string;
}): Promise<PushCompare> {
  const compared = await readWithInstallationClient(
    input.installationId,
    (octokit) =>
      compareBranchFileChangesWithProviderResult(
        octokit,
        input.owner,
        input.repo,
        input.baseRef,
        input.afterSha
      )
  );
  if (compared.status !== GitHubProviderResultStatus.Success) {
    return UNMEASURED_PUSH_COMPARE;
  }
  const { capped, files, mergeBaseSha } = compared.value;
  return {
    baseSha: mergeBaseSha,
    lineDelta: capped || files.length === 0 ? null : sumChangedFileLines(files),
  };
}

function sumChangedFileLines(
  files: readonly GitHubChangedFile[]
): PushLineDelta | null {
  let linesAdded = 0;
  let linesRemoved = 0;
  for (const file of files) {
    if (
      !(
        isStorableInt4Count(file.additions) &&
        isStorableInt4Count(file.deletions)
      )
    ) {
      return null;
    }
    linesAdded += file.additions;
    linesRemoved += file.deletions;
  }
  return isStorableInt4Count(linesAdded) && isStorableInt4Count(linesRemoved)
    ? { linesAdded, linesRemoved }
    : null;
}
