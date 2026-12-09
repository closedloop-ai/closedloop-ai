import { PROJECT_ARTIFACT_BOARD_UNASSIGNED_FILTER } from "@repo/api/src/types/project-artifact-board-page";
import { ARTIFACT_GROUP_NO_VALUE } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-grouping";
import { UNASSIGNED_ASSIGNEE_LABEL } from "@repo/app/shared/lib/user-utils";

export function assigneeRosterIds(
  users: readonly { readonly id: string }[] | undefined
): string[] | undefined {
  return (
    users && [
      ...users.map((user) => user.id),
      PROJECT_ARTIFACT_BOARD_UNASSIGNED_FILTER,
      UNASSIGNED_ASSIGNEE_LABEL,
      ARTIFACT_GROUP_NO_VALUE,
    ]
  );
}
