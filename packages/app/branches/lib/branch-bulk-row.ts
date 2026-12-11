import { ArtifactBulkKind } from "@repo/api/src/types/artifact-bulk-action";
import type { ArtifactBulkRow } from "../../shared/bulk-actions/registry";
import type { BranchRow } from "./branch-row";

export function branchBulkRow(row: BranchRow): ArtifactBulkRow {
  return { id: row.id, kind: ArtifactBulkKind.Branch, label: row.branchName };
}
