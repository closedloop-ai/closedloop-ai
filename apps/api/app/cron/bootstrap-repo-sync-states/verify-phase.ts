import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import {
  markOrgRepoSyncBootstrapStale,
  reconcileOrgRepoSyncStatesBestEffort,
} from "@/lib/github/github-repo-sync-state";
import {
  selectOrgIdsWithDueObservedRepositories,
  VERIFY_ORG_BATCH,
} from "@/lib/github/observed-repository-discovery";
import { verifyObservedRepositories } from "@/lib/github/observed-repository-verifier";

const LOG_PREFIX = "[bootstrap-repo-sync-states/verify]";

export const VERIFY_DEADLINE_MS = 90_000;

export type ObservedRepositoryVerificationSummary = {
  orgsSelected: number;
  orgsFailed: number;
  orgsReconciled: number;
  repositoriesAttempted: number;
  repositoriesVerified: number;
  repositoriesDenied: number;
  repositoriesDeferred: number;
  stoppedOnDeadline: boolean;
};

export async function runObservedRepositoryVerification(
  options: { now?: Date } = {}
): Promise<ObservedRepositoryVerificationSummary> {
  const now = options.now ?? new Date();
  const startMs = Date.now();
  const summary: ObservedRepositoryVerificationSummary = {
    orgsSelected: 0,
    orgsFailed: 0,
    orgsReconciled: 0,
    repositoriesAttempted: 0,
    repositoriesVerified: 0,
    repositoriesDenied: 0,
    repositoriesDeferred: 0,
    stoppedOnDeadline: false,
  };
  let organizationIds: string[];
  try {
    organizationIds = await selectOrgIdsWithDueObservedRepositories(
      VERIFY_ORG_BATCH,
      now
    );
  } catch (error) {
    log.error(`${LOG_PREFIX} due-org selection failed`, {
      error: parseError(error),
    });
    return summary;
  }
  summary.orgsSelected = organizationIds.length;

  for (const organizationId of organizationIds) {
    let result:
      | Awaited<ReturnType<typeof verifyObservedRepositories>>
      | undefined;
    try {
      result = await verifyObservedRepositories({ organizationId }, { now });
    } catch (error) {
      summary.orgsFailed += 1;
      log.error(`${LOG_PREFIX} org verification failed`, {
        organizationId,
        error: parseError(error),
      });
    }

    if (result) {
      summary.repositoriesAttempted += result.attempted;
      summary.repositoriesVerified += result.verified;
      summary.repositoriesDenied += result.denied;
      summary.repositoriesDeferred += result.deferred;
      if (result.verified > 0) {
        await unsettleAndRetierOrg(organizationId, now);
        summary.orgsReconciled += 1;
      }
    }

    if (Date.now() - startMs >= VERIFY_DEADLINE_MS) {
      summary.stoppedOnDeadline = true;
      break;
    }
  }

  return summary;
}

type BootstrapMarkerClearResult =
  | { cleared: true }
  | { cleared: false; error: unknown };

async function unsettleOrgBootstrapBestEffort(
  organizationId: string
): Promise<BootstrapMarkerClearResult> {
  try {
    await markOrgRepoSyncBootstrapStale(organizationId);
    return { cleared: true };
  } catch (error) {
    return { cleared: false, error };
  }
}

async function unsettleAndRetierOrg(
  organizationId: string,
  now: Date
): Promise<void> {
  const initialClear = await unsettleOrgBootstrapBestEffort(organizationId);
  await reconcileOrgRepoSyncStatesBestEffort(organizationId, { now });
  if (initialClear.cleared) {
    return;
  }

  const retryClear = await unsettleOrgBootstrapBestEffort(organizationId);
  if (retryClear.cleared) {
    return;
  }
  log.error(`${LOG_PREFIX} bootstrap marker clear failed after re-tier`, {
    organizationId,
    error: parseError(retryClear.error),
  });
}
