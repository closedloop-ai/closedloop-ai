import { withDb } from "@repo/database";
import type { BranchArtifactRow } from "@/app/branches/branch-read-service/persisted-row-read";
import type { BranchStoredListValues } from "@/app/branches/branch-read-service/stored-list-values";
import { StoredValueKey } from "@/app/stored-values/stored-value-types";
import { STORED_VALUE_ORACLES } from "./render-audit";

export async function readOracleListValues(
  organizationId: string
): Promise<ReadonlyMap<string, BranchStoredListValues>> {
  const [changes, sessions, activity] = await withDb((db) =>
    Promise.all([
      db.$queryRaw<PullRequestAndChangesOracleRow[]>(
        STORED_VALUE_ORACLES[StoredValueKey.PullRequestAndChanges](
          organizationId
        )
      ),
      db.$queryRaw<SessionLinkFactsOracleRow[]>(
        STORED_VALUE_ORACLES[StoredValueKey.SessionLinkFacts](organizationId)
      ),
      db.$queryRaw<LastActivityOracleRow[]>(
        STORED_VALUE_ORACLES[StoredValueKey.LastActivity](organizationId)
      ),
    ])
  );
  const sessionCountById = new Map(
    sessions.map((row) => [row.target_id, row.session_count])
  );
  const lastActivityById = new Map(
    activity.map((row) => [row.target_id, row.last_activity_at])
  );
  return new Map(
    changes.map((row) => [
      row.target_id,
      {
        listStatus: row.list_status,
        listPullRequestDetailId: row.list_pull_request_detail_id,
        associatedPullRequestCount: row.associated_pull_request_count,
        listPullRequestObserved: row.list_pull_request_observed,
        locAdditions: row.loc_additions,
        locDeletions: row.loc_deletions,
        locFilesChanged: row.loc_files_changed,
        locCacheAdditions: row.loc_cache_additions,
        locCacheDeletions: row.loc_cache_deletions,
        sessionCount: requiredOracleValue(sessionCountById, row.target_id),
        lastActivityAt: requiredOracleValue(lastActivityById, row.target_id),
      },
    ])
  );
}

export function withOracleListValues(
  rows: readonly BranchArtifactRow[],
  oracle: ReadonlyMap<string, BranchStoredListValues>
): BranchArtifactRow[] {
  return rows.map((row) => ({
    ...row,
    branch: { ...row.branch, ...requiredOracleValue(oracle, row.id) },
  }));
}

function requiredOracleValue<Value>(
  values: ReadonlyMap<string, Value>,
  branchId: string
): Value {
  const value = values.get(branchId);
  if (value === undefined) {
    throw new Error(`no oracle row for Branch ${branchId}`);
  }
  return value;
}

type PullRequestAndChangesOracleRow = {
  target_id: string;
  list_pull_request_detail_id: string | null;
  associated_pull_request_count: number;
  list_pull_request_observed: boolean;
  list_status: string | null;
  loc_additions: number | null;
  loc_deletions: number | null;
  loc_files_changed: number | null;
  loc_cache_additions: number | null;
  loc_cache_deletions: number | null;
};

type SessionLinkFactsOracleRow = { target_id: string; session_count: number };

type LastActivityOracleRow = {
  target_id: string;
  last_activity_at: Date | null;
};
