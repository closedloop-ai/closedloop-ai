import type { Priority } from "@repo/api/src/types/common";
import type { ProjectStatus } from "@repo/api/src/types/project";
import type { ProjectSummaryRow } from "./project-summary-row";

export type ProjectGroupChange = Readonly<{
  nextRow: ProjectSummaryRow;
  previousRow: ProjectSummaryRow;
}>;

type ProjectGroupChangeFields = {
  assigneeId?: string | null;
  priority?: Priority | null;
  status?: { next: ProjectStatus; previous: ProjectStatus };
};

export function projectGroupChangeFields({
  nextRow,
  previousRow,
}: ProjectGroupChange): ProjectGroupChangeFields {
  const fields: ProjectGroupChangeFields = {};
  if (nextRow.priority !== previousRow.priority) {
    fields.priority = nextRow.priority;
  }
  const nextOwnerId = nextRow.owner?.id ?? null;
  if (nextOwnerId !== (previousRow.owner?.id ?? null)) {
    fields.assigneeId = nextOwnerId;
  }
  if (
    nextRow.status &&
    previousRow.status &&
    nextRow.status !== previousRow.status
  ) {
    fields.status = { next: nextRow.status, previous: previousRow.status };
  }
  return fields;
}
