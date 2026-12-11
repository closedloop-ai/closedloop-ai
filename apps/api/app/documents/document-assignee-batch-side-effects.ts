import type { NotificationActorKind } from "@repo/api/src/types/notification";
import { SearchEntityType } from "@repo/api/src/types/search-entity-kind";
import { searchIndexService } from "@/app/search/search-index-service";
import { dispatchOwnershipNotifications } from "@/lib/ownership-notifications";

export function emitBatchDocumentAssigneeSideEffects(input: {
  actorUserId: string;
  actorKind?: NotificationActorKind;
  organizationId: string;
  assigneeId: string | null;
  changes: readonly {
    artifactId: string;
    before: string | null;
  }[];
}): void {
  if (input.changes.length === 0) {
    return;
  }
  dispatchOwnershipNotifications(
    input.organizationId,
    input.changes.map((change) => ({
      organizationId: input.organizationId,
      artifactId: change.artifactId,
      previousAssigneeId: change.before,
      assigneeId: input.assigneeId,
      actorId: input.actorUserId,
      ...(input.actorKind ? { actorKind: input.actorKind } : {}),
    }))
  );
  try {
    searchIndexService.updateAssigneeManyAfterCommit(
      {
        organizationId: input.organizationId,
        entityType: SearchEntityType.Document,
      },
      input.changes.map((change) => change.artifactId),
      input.assigneeId
    );
  } catch {}
}
