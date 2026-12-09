import { withDb } from "@repo/database";
import { log } from "@repo/observability/log";
import {
  ChannelKind,
  formatChannelAddress,
} from "@repo/realtime-contract/channels";
import { DocumentVersionSignalType } from "@repo/realtime-contract/signals";
import { emitSignal } from "@repo/realtime-server/emit-signal";
import { realtimeServerClient } from "@/app/realtime/internal/server-client";

export type PublishedVersion = {
  organizationId: string;
  documentId: string;
  version: number;
};

export async function emitDocumentVersionPublished({
  organizationId,
  documentId,
  version,
}: PublishedVersion): Promise<void> {
  try {
    const channel = formatChannelAddress(
      ChannelKind.DocumentVersions,
      organizationId,
      [documentId]
    );
    const signal = {
      type: DocumentVersionSignalType.Published,
      data: { version },
    };
    const published = await realtimeServerClient().publish(channel, signal);
    if (!published.ok) {
      await withDb((db) => emitSignal(db, channel, signal));
    }
  } catch {
    log.error("Document version signal failed", {
      event: DOCUMENT_VERSION_SIGNAL_FAILED_EVENT,
      documentId,
      organizationId,
      version,
    });
  }
}

export const DOCUMENT_VERSION_SIGNAL_FAILED_EVENT =
  "document_version.signal_failed";
