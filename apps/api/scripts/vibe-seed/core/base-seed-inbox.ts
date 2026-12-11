import { ArtifactType } from "@repo/api/src/types/artifact";
import { DocumentStatus, IssueStatus } from "@repo/api/src/types/document";
import { NotificationType } from "@repo/api/src/types/notification";
import { notificationService } from "@/app/notifications/service";
import type { VibeSeedContext } from "../stage";
import { signedInPersonId } from "./base-seed-roster";

const CLOSED_STATUSES: readonly string[] = [
  IssueStatus.Done,
  IssueStatus.Canceled,
  DocumentStatus.Executed,
  DocumentStatus.Obsolete,
];

export async function seedInboxNotifications(
  context: VibeSeedContext
): Promise<void> {
  const admin = signedInPersonId(context);
  const assigned = await context.prisma.artifact.findMany({
    where: {
      organizationId: context.organizationId,
      type: ArtifactType.Document,
      assigneeId: admin,
      createdById: { not: admin },
      status: { notIn: [...CLOSED_STATUSES] },
    },
    orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
    select: { id: true, createdById: true },
  });
  const seeded = await context.prisma.notification.findMany({
    where: {
      organizationId: context.organizationId,
      recipientId: admin,
      type: NotificationType.OwnershipChange,
      artifactId: { in: assigned.map((artifact) => artifact.id) },
    },
    select: { artifactId: true },
  });
  const alreadySeeded = new Set(seeded.map((row) => row.artifactId));
  const changes = assigned.flatMap((artifact) =>
    artifact.createdById && !alreadySeeded.has(artifact.id)
      ? [
          {
            artifactId: artifact.id,
            previousAssigneeId: null,
            assigneeId: admin,
            actorId: artifact.createdById,
          },
        ]
      : []
  );
  const result = await notificationService.ownershipChangedBatch(
    context.organizationId,
    changes
  );
  if (!result.ok) {
    throw new Error(`inbox: ownership notifications failed (${result.error})`);
  }
  context.log(`inbox: ${changes.length} ownership notification(s) written`);
}
