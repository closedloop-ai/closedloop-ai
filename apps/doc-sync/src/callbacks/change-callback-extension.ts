import { randomUUID } from "node:crypto";
import type { Extension } from "@hocuspocus/server";
import { DOCUMENT_FRAGMENT_FIELD } from "@repo/document-schema/collaboration-field";
import {
  DOC_SYNC_CALLBACK_MAX_EDITORS,
  DOC_SYNC_CALLBACK_MAX_MENTIONS,
  type DocSyncMention,
} from "@repo/realtime-contract/doc-sync-internal";
import type { DocumentStorage } from "../storage/document-storage";
import { storeOrRetryLater } from "../storage/retry-failed-store";
import type { ChangeCallbackQueue } from "./change-callback-queue";
import {
  type ChangeLedger,
  type LedgerEntry,
  mergeLedgerEntries,
} from "./change-ledger";
import {
  attributedMentions,
  createMentionAttribution,
  mergeMentionActors,
} from "./mention-attribution";
import { currentMentions } from "./mentions";

type StoreSnapshot = {
  entry: LedgerEntry;
  mentions: DocSyncMention[];
  truncated: boolean;
  mentionActors: ReadonlyMap<string, string>;
};

export function changeCallbackExtension({
  ledger,
  queue,
  isDeleted,
}: {
  ledger: ChangeLedger;
  queue: Pick<ChangeCallbackQueue, "enqueue">;
  isDeleted: DocumentStorage["isDeleted"];
}): Extension {
  const attribution = createMentionAttribution();
  const snapshots = new Map<string, StoreSnapshot>();
  const snapshotFailures = new Map<string, unknown>();

  return {
    afterLoadDocument: ({ documentName, document }) => {
      attribution.loaded(documentName, document);
      return Promise.resolve();
    },
    onChange: (payload) => {
      ledger.record(payload);
      attribution.changed(payload);
      return Promise.resolve();
    },
    onStoreDocument: ({ documentName, document }) => {
      try {
        const { mentions, truncated } = currentMentions(
          document.getXmlFragment(DOCUMENT_FRAGMENT_FIELD),
          DOC_SYNC_CALLBACK_MAX_MENTIONS
        );
        const entry = mergeLedgerEntries(
          snapshots.get(documentName)?.entry,
          ledger.take(documentName)
        );
        if (entry !== undefined) {
          snapshots.set(documentName, {
            entry,
            mentions,
            truncated,
            mentionActors: mergeMentionActors(
              snapshots.get(documentName)?.mentionActors,
              attribution.take(documentName)
            ),
          });
        }
      } catch (error) {
        snapshotFailures.set(documentName, error);
      }
      return Promise.resolve();
    },
    afterStoreDocument: async (payload) => {
      const { documentName } = payload;
      if (snapshotFailures.has(documentName)) {
        const failure = snapshotFailures.get(documentName);
        snapshotFailures.delete(documentName);
        return Promise.reject(failure);
      }
      const snapshot = snapshots.get(documentName);
      snapshots.delete(documentName);
      if (snapshot === undefined) {
        return Promise.resolve();
      }
      let deleted: boolean;
      try {
        deleted = await storeOrRetryLater(payload, () =>
          isDeleted(documentName)
        );
      } catch (error) {
        restoreSnapshot(snapshots, documentName, snapshot);
        throw error;
      }
      if (deleted) {
        return Promise.resolve();
      }
      const { entry, mentions, truncated, mentionActors } = snapshot;
      const editorUserIds = [...entry.editorUserIds].slice(
        0,
        DOC_SYNC_CALLBACK_MAX_EDITORS
      );
      queue.enqueue({
        callbackId: randomUUID(),
        documentName,
        sources: [...entry.sources],
        editorUserIds,
        firstChangedAt: new Date(entry.firstChangedAt).toISOString(),
        lastChangedAt: new Date(entry.lastChangedAt).toISOString(),
        mentions: attributedMentions(mentions, mentionActors, editorUserIds),
        mentionsTruncated: truncated,
      });
      return Promise.resolve();
    },
    afterUnloadDocument: ({ documentName }) => {
      ledger.forget(documentName);
      attribution.forget(documentName);
      snapshots.delete(documentName);
      snapshotFailures.delete(documentName);
      return Promise.resolve();
    },
  };
}

function restoreSnapshot(
  snapshots: Map<string, StoreSnapshot>,
  documentName: string,
  snapshot: StoreSnapshot
): void {
  const newer = snapshots.get(documentName);
  const entry = newer && mergeLedgerEntries(snapshot.entry, newer.entry);
  snapshots.set(
    documentName,
    newer && entry
      ? {
          ...newer,
          entry,
          mentionActors: mergeMentionActors(
            snapshot.mentionActors,
            newer.mentionActors
          ),
        }
      : snapshot
  );
}
