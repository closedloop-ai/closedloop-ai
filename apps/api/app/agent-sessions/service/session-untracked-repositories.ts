import type { MonitoredActivityRetainedSnapshot } from "@repo/api/src/types/artifact-activity";
import { normalizeRepoFullName } from "@repo/api/src/types/branch-repository";
import {
  MonitoredTargetDisposition,
  monitoredActivityTargetUrl,
} from "@repo/api/src/types/monitored-activity-target";
import { ArtifactRefTargetKind } from "@repo/api/src/types/session-artifact-link";
import type { SessionUntrackedRepositoryTarget } from "@repo/api/src/types/session-untracked-repository";
import { withDb } from "@repo/database";
import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { FixedWindowRateLimiter } from "@/lib/fixed-window-rate-limiter";
import { MONITORED_ACTIVITY_RETAINED_SNAPSHOT_SCHEMA } from "./monitored-session-activity-retained-snapshot";
import { sessionUntrackedRepositoryRowsQuery } from "./session-untracked-repositories-rows";

export async function readSessionUntrackedRepositoryTargets(input: {
  organizationId: string;
  sessionArtifactId: string;
}): Promise<SessionUntrackedRepositoryTarget[] | undefined> {
  let rows: RetainedRow[];
  try {
    rows = await readRetainedRows(input);
  } catch (error) {
    log.error(SESSION_UNTRACKED_REPOSITORIES_READ_FAILED_EVENT, {
      organizationId: input.organizationId,
      sessionId: input.sessionArtifactId,
      error: parseError(error),
    });
    return undefined;
  }
  const { targets, unreadableRowCount } =
    toSessionUntrackedRepositoryTargets(rows);
  if (unreadableRowCount > 0) {
    reportUnreadableRetainedRows({
      organizationId: input.organizationId,
      sessionId: input.sessionArtifactId,
      unreadableRows: unreadableRowCount,
    });
  }
  return targets.length === 0 ? undefined : targets;
}

export function toSessionUntrackedRepositoryTargets(
  rows: readonly RetainedRow[]
): {
  targets: SessionUntrackedRepositoryTarget[];
  unreadableRowCount: number;
} {
  const byKey = new Map<string, SessionUntrackedRepositoryTarget>();
  let unreadableRowCount = 0;
  for (const row of rows) {
    const parsed = MONITORED_ACTIVITY_RETAINED_SNAPSHOT_SCHEMA.safeParse(
      row.after
    );
    if (!parsed.success || parsed.data.repositoryFullName.length === 0) {
      unreadableRowCount += 1;
      continue;
    }
    if (!UNTRACKED_DISPOSITION[parsed.data.disposition]) {
      continue;
    }
    const target = toUntrackedTarget(parsed.data);
    const key = untrackedTargetSortKey(target);
    if (!byKey.has(key)) {
      byKey.set(key, target);
    }
  }
  const targets = [...byKey.entries()]
    .sort(([left], [right]) => compareStrings(left, right))
    .map(([, target]) => target);
  return { targets, unreadableRowCount };
}

function readRetainedRows(input: {
  organizationId: string;
  sessionArtifactId: string;
}): Promise<RetainedRow[]> {
  return withDb((db) =>
    db.$queryRaw<RetainedRow[]>(
      sessionUntrackedRepositoryRowsQuery({
        ...input,
        untrackedDispositions: UNTRACKED_DISPOSITIONS,
      })
    )
  );
}

function reportUnreadableRetainedRows(context: {
  organizationId: string;
  sessionId: string;
  unreadableRows: number;
}): void {
  if (
    !unreadableRowEmissionBudget.attempt(context.organizationId, Date.now())
  ) {
    return;
  }
  log.warn(UNREADABLE_UNTRACKED_REPOSITORY_ROWS_EVENT, context);
}

export function resetUnreadableUntrackedRepositoryRowEmissionBudget(): void {
  unreadableRowEmissionBudget.clear();
}

type RetainedRow = { id: string; after: unknown };

function toUntrackedTarget(
  snapshot: MonitoredActivityRetainedSnapshot
): SessionUntrackedRepositoryTarget {
  const target =
    snapshot.kind === ArtifactRefTargetKind.PullRequest
      ? {
          kind: snapshot.kind,
          repositoryFullName: snapshot.repositoryFullName,
          prNumber: snapshot.prNumber,
        }
      : {
          kind: snapshot.kind,
          repositoryFullName: snapshot.repositoryFullName,
          branchName: snapshot.branchName,
        };
  const url =
    snapshot.url !== undefined &&
    snapshot.url === monitoredActivityTargetUrl(target)
      ? snapshot.url
      : undefined;
  return url === undefined ? target : { ...target, url };
}

function untrackedTargetSortKey(
  target: SessionUntrackedRepositoryTarget
): string {
  const repository = normalizeRepoFullName(target.repositoryFullName);
  const address =
    target.kind === ArtifactRefTargetKind.PullRequest
      ? String(target.prNumber).padStart(PR_NUMBER_SORT_WIDTH, "0")
      : target.branchName;
  return [repository, target.kind, address].join("\u0000");
}

function compareStrings(left: string, right: string): number {
  if (left === right) {
    return 0;
  }
  return left < right ? -1 : 1;
}

const UNTRACKED_DISPOSITION: Record<MonitoredTargetDisposition, boolean> = {
  [MonitoredTargetDisposition.IntentionallyAbsent]: false,
  [MonitoredTargetDisposition.RepositoryUnfetchable]: true,
  [MonitoredTargetDisposition.RepositoryOutOfScope]: true,
  [MonitoredTargetDisposition.RepositoryIdentityUnknown]: false,
  [MonitoredTargetDisposition.AuthorityConflict]: false,
  [MonitoredTargetDisposition.ProviderIdentityAmbiguous]: false,
  [MonitoredTargetDisposition.TargetNotMaterialized]: false,
  [MonitoredTargetDisposition.HoldExpired]: false,
};

const UNTRACKED_DISPOSITIONS = Object.values(MonitoredTargetDisposition).filter(
  (disposition) => UNTRACKED_DISPOSITION[disposition]
);

const PR_NUMBER_SORT_WIDTH = 12;

export const SESSION_UNTRACKED_REPOSITORIES_READ_FAILED_EVENT =
  "agent_session_untracked_repositories_read_failed";

export const UNREADABLE_UNTRACKED_REPOSITORY_ROWS_EVENT =
  "agent_session_untracked_repository_rows_unreadable";

const unreadableRowEmissionBudget = new FixedWindowRateLimiter({
  maxEntries: 10_000,
  maxRequests: 1,
  windowMs: 60_000,
});
