import { Result } from "@repo/api/src/types/result";
import { ArtifactType, withDb } from "@repo/database";
import { log } from "@repo/observability/log";
import {
  type DocSyncChangeCallback,
  DocSyncMentionKind,
} from "@repo/realtime-contract/doc-sync-internal";

import { notificationService } from "@/app/notifications/service";
import { scheduleNotificationWrite } from "@/lib/notification-write-effects";

export const DOC_SYNC_CHANGE_RECEIVED_EVENT = "doc_sync.change_received";

export const docSyncChangeService = { findDocumentId, receive };

async function findDocumentId({
  organizationId,
  slug,
}: {
  organizationId: string;
  slug: string;
}): Promise<string | null> {
  const artifact = await withDb((db) =>
    db.artifact.findFirst({
      where: { organizationId, slug, type: ArtifactType.DOCUMENT },
      select: { id: true },
    })
  );
  return artifact?.id ?? null;
}

function receive({
  documentId,
  organizationId,
  change,
}: {
  documentId: string;
  organizationId: string;
  change: DocSyncChangeCallback;
}): Promise<void> {
  log.debug(DOC_SYNC_CHANGE_RECEIVED_EVENT, {
    event: DOC_SYNC_CHANGE_RECEIVED_EVENT,
    documentId,
    organizationId,
    callbackId: change.callbackId,
    sources: change.sources,
    editorCount: change.editorUserIds.length,
    mentionCount: change.mentions.length,
    mentionsTruncated: change.mentionsTruncated,
  });
  const recipientsByActor = new Map<string, string[]>();
  for (const mention of change.mentions) {
    const actorId =
      mention.actorIndex === undefined
        ? undefined
        : change.editorUserIds[mention.actorIndex];
    if (mention.kind !== DocSyncMentionKind.User || actorId === undefined) {
      continue;
    }
    const recipients = recipientsByActor.get(actorId) ?? [];
    recipients.push(mention.id);
    recipientsByActor.set(actorId, recipients);
  }
  if (recipientsByActor.size > 0) {
    scheduleNotificationWrite(organizationId, async () => {
      for (const [actorId, mentionedUserIds] of recipientsByActor) {
        const result = await notificationService.documentMentions({
          organizationId,
          artifactId: documentId,
          actorId,
          mentionedUserIds,
        });
        if (!result.ok) {
          return result;
        }
      }
      return Result.ok(undefined);
    });
  }
  return Promise.resolve();
}
