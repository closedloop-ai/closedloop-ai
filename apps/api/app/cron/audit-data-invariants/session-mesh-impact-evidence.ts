import { GitHubPRState } from "@repo/api/src/types/github-status";
import { withDb } from "@repo/database";
import { GitHubTargetMergeability } from "@repo/github/pull-request-target-mergeability";
import type { InvariantCheckResult } from "./service";

export function checkSessionMeshImpactEvidence(
  sampleLimit: number
): Promise<InvariantCheckResult> {
  return withDb(async (db) => {
    const rows = await db.$queryRaw<Array<{ id: string; total: bigint }>>`
      SELECT id::text AS id, COUNT(*) OVER () AS total FROM (
      SELECT id::text AS id FROM session_mesh_target_conflict_states
      WHERE last_state NOT IN (${GitHubTargetMergeability.Clean}, ${GitHubTargetMergeability.Conflicting}, ${GitHubTargetMergeability.Unknown})
        OR last_pr_state NOT IN (${GitHubPRState.Open}, ${GitHubPRState.Closed}, ${GitHubPRState.Merged})
        OR (open_episode_key IS NULL) <> (open_episode_started_at IS NULL)
        OR (last_state = ${GitHubTargetMergeability.Clean} AND open_episode_key IS NOT NULL)
        OR (last_pr_state <> ${GitHubPRState.Open} AND open_episode_key IS NOT NULL)
      UNION ALL
      SELECT id::text AS id FROM session_mesh_coordination_events WHERE evidence_invalid = true
      UNION ALL
      SELECT source_key AS id FROM session_mesh_impact_facts WHERE invalid_reason IS NOT NULL
      ) invalid
      ORDER BY id
      LIMIT ${sampleLimit}
    `;
    return {
      count: Number(rows[0]?.total ?? 0n),
      sampleIds: rows.map((row) => row.id),
    };
  });
}
