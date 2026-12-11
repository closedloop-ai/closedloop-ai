import { ArtifactBulkKind } from "@repo/api/src/types/artifact-bulk-action";
import type { ArtifactBulkRow } from "@repo/app/shared/bulk-actions/registry";
import type { SessionTableRow } from "./session-list-row";

export function sessionBulkRow(row: SessionTableRow): ArtifactBulkRow {
  return {
    id: row.id,
    kind: ArtifactBulkKind.Session,
    label: row.name || row.id,
  };
}
