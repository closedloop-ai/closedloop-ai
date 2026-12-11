import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import {
  markOrgRepoSyncBootstrapAttempt,
  reconcileOrgRepoSyncStates,
  selectUnbootstrappedOrgIds,
} from "@/lib/github/github-repo-sync-state";
import {
  type ObservedRepositoryVerificationSummary,
  runObservedRepositoryVerification,
} from "./verify-phase";

export const BOOTSTRAP_ORG_BATCH = 25;
export const BOOTSTRAP_DEADLINE_MS = 240_000;
export const BOOTSTRAP_ORG_WARN_REPOS = 500;

const LOG_PREFIX = "[bootstrap-repo-sync-states]";

export type BootstrapSummary = {
  orgsSelected: number;
  orgsBootstrapped: number;
  orgsPartial: number;
  orgsFailed: number;
  reposMaterialized: number;
  reposFailed: number;
  stoppedOnDeadline: boolean;
  observedRepositoryVerification: ObservedRepositoryVerificationSummary;
};

export const githubRepoSyncStateBootstrapService = {
  async run(options: { now?: Date } = {}): Promise<BootstrapSummary> {
    const now = options.now ?? new Date();
    const startMs = Date.now();
    const observedRepositoryVerification =
      await runObservedRepositoryVerification({ now });
    const orgIds = await selectUnbootstrappedOrgIds(BOOTSTRAP_ORG_BATCH);

    const summary: BootstrapSummary = {
      orgsSelected: orgIds.length,
      orgsBootstrapped: 0,
      orgsPartial: 0,
      orgsFailed: 0,
      reposMaterialized: 0,
      reposFailed: 0,
      stoppedOnDeadline: false,
      observedRepositoryVerification,
    };

    for (const organizationId of orgIds) {
      try {
        await markOrgRepoSyncBootstrapAttempt(organizationId, now);
        const result = await reconcileOrgRepoSyncStates(organizationId, {
          now,
        });
        summary.reposMaterialized += result.repoCount - result.failedRepoCount;
        summary.reposFailed += result.failedRepoCount;
        if (result.settled) {
          summary.orgsBootstrapped += 1;
          if (result.repoCount > BOOTSTRAP_ORG_WARN_REPOS) {
            log.warn(`${LOG_PREFIX} large org bootstrapped`, {
              organizationId,
              repoCount: result.repoCount,
            });
          }
        } else {
          summary.orgsPartial += 1;
          if (result.repoCount === 0) {
            log.warn(`${LOG_PREFIX} selected org derived no candidate repos`, {
              organizationId,
            });
          }
        }
      } catch (error) {
        summary.orgsFailed += 1;
        log.error(`${LOG_PREFIX} org bootstrap failed`, {
          organizationId,
          error: parseError(error),
        });
      }

      if (Date.now() - startMs >= BOOTSTRAP_DEADLINE_MS) {
        summary.stoppedOnDeadline = true;
        break;
      }
    }

    return summary;
  },
};
