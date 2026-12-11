import { LinkType } from "@repo/api/src/types/artifact";
import { v7 as uuidv7 } from "uuid";
import type { AgentSessionUpsertTx } from "../records";

export type SessionBranchLinkRow = {
  targetId: string;
  data: {
    metadata: unknown;
    branchParticipation: string | null;
    branchParticipationMethod: string | null;
    branchParticipationObservedAt: Date | null;
  };
};

export async function upsertSessionBranchLinkRows(
  tx: AgentSessionUpsertTx,
  input: {
    organizationId: string;
    sessionArtifactId: string;
    rows: readonly SessionBranchLinkRow[];
  }
): Promise<void> {
  if (input.rows.length === 0) {
    return;
  }
  const ordered = [...input.rows].sort((left, right) =>
    left.targetId.localeCompare(right.targetId)
  );
  await tx.$executeRaw`
    INSERT INTO artifact_links (id, organization_id, source_id, target_id, link_type, metadata,
      branch_participation, branch_participation_method, branch_participation_observed_at)
    SELECT incoming.id, ${input.organizationId}::uuid, ${input.sessionArtifactId}::uuid, incoming.target_id,
      ${LinkType.RelatesTo}::"LinkType", incoming.metadata::jsonb,
      incoming.branch_participation, incoming.branch_participation_method,
      incoming.branch_participation_observed_at
    FROM unnest(
      ${ordered.map(() => uuidv7())}::uuid[],
      ${ordered.map((row) => row.targetId)}::uuid[],
      ${ordered.map((row) => JSON.stringify(row.data.metadata))}::text[],
      ${ordered.map((row) => row.data.branchParticipation)}::text[],
      ${ordered.map((row) => row.data.branchParticipationMethod)}::text[],
      ${ordered.map((row) => row.data.branchParticipationObservedAt?.toISOString() ?? null)}::timestamp[]
    ) AS incoming(id, target_id, metadata, branch_participation, branch_participation_method, branch_participation_observed_at)
    ON CONFLICT (source_id, target_id, link_type) DO UPDATE SET
      metadata = EXCLUDED.metadata,
      branch_participation = EXCLUDED.branch_participation,
      branch_participation_method = EXCLUDED.branch_participation_method,
      branch_participation_observed_at = EXCLUDED.branch_participation_observed_at
    WHERE artifact_links.organization_id = EXCLUDED.organization_id
  `;
}
