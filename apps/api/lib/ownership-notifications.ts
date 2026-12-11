import { NotificationActorKind } from "@repo/api/src/types/notification";
import { notificationService } from "@/app/notifications/service";
import type { ArtifactEditAuthMethod } from "@/lib/auth/artifact-edit-auth-method";
import { scheduleNotificationWrite } from "./notification-write-effects";

export function dispatchOwnershipNotification(
  input: Parameters<typeof notificationService.ownershipChanged>[0]
): void {
  scheduleNotificationWrite(input.organizationId, () =>
    notificationService.ownershipChanged(input)
  );
}

export function notificationActorKindForAuth(
  authMethod: ArtifactEditAuthMethod
) {
  return authMethod === "api_key"
    ? NotificationActorKind.Agent
    : NotificationActorKind.User;
}

export function dispatchInferredOwnershipNotifications(
  organizationId: string,
  rows: readonly { artifactId: string; assigneeId: string }[]
): void {
  dispatchOwnershipNotifications(
    organizationId,
    rows.map((row) => ({
      organizationId,
      artifactId: row.artifactId,
      previousAssigneeId: null,
      assigneeId: row.assigneeId,
      actorId: null,
      actorKind: NotificationActorKind.External,
    }))
  );
}

export function dispatchOwnershipNotifications(
  organizationId: string,
  inputs: readonly Parameters<typeof notificationService.ownershipChanged>[0][]
): void {
  if (inputs.length === 0) {
    return;
  }
  scheduleNotificationWrite(organizationId, () =>
    notificationService.ownershipChangedBatch(organizationId, inputs)
  );
}
