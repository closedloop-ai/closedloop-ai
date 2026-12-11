import { isTransactionOrigin, type onChangePayload } from "@hocuspocus/server";
import {
  DOC_SYNC_CALLBACK_MAX_EDITORS,
  DocSyncChangeSource,
  docSyncCallbackIdSchema,
} from "@repo/realtime-contract/doc-sync-internal";
import { z } from "zod";
import { docSyncConnectionContextSchema } from "../auth/connection-hooks";

export type LedgerEntry = {
  sources: Set<DocSyncChangeSource>;
  editorUserIds: Set<string>;
  firstChangedAt: number;
  lastChangedAt: number;
};

export type ChangeLedger = {
  record(
    payload: Pick<
      onChangePayload,
      "documentName" | "transactionOrigin" | "context"
    >
  ): void;
  take(documentName: string): LedgerEntry | undefined;
  forget(documentName: string): void;
};

export function createChangeLedger({
  now = Date.now,
}: {
  now?: () => number;
} = {}): ChangeLedger {
  const entries = new Map<string, LedgerEntry>();

  return {
    record({ documentName, transactionOrigin, context }) {
      const change = changeOf(transactionOrigin, context);
      if (change === undefined) {
        return;
      }
      const at = now();
      const entry = entries.get(documentName) ?? {
        sources: new Set(),
        editorUserIds: new Set(),
        firstChangedAt: at,
        lastChangedAt: at,
      };
      entry.sources.add(change.source);
      if (
        change.userId !== undefined &&
        entry.editorUserIds.size < DOC_SYNC_CALLBACK_MAX_EDITORS &&
        docSyncCallbackIdSchema.safeParse(change.userId).success
      ) {
        entry.editorUserIds.add(change.userId);
      }
      entry.lastChangedAt = at;
      entries.set(documentName, entry);
    },
    take(documentName) {
      const entry = entries.get(documentName);
      entries.delete(documentName);
      return entry;
    },
    forget(documentName) {
      entries.delete(documentName);
    },
  };
}

function changeOf(
  origin: unknown,
  context: unknown
): { source: DocSyncChangeSource; userId?: string } | undefined {
  if (!isTransactionOrigin(origin)) {
    return;
  }
  if (origin.source === "connection") {
    return {
      source: DocSyncChangeSource.Connection,
      userId: docSyncConnectionContextSchema.safeParse(context).data?.userId,
    };
  }
  if (origin.source === "local") {
    const source = localContextSchema.safeParse(context).data?.source;
    return source === undefined ? undefined : { source };
  }
  return;
}

const localContextSchema = z.object({
  source: z.enum(Object.values(DocSyncChangeSource)),
});

export function mergeLedgerEntries(
  older: LedgerEntry | undefined,
  newer: LedgerEntry | undefined
): LedgerEntry | undefined {
  if (older === undefined || newer === undefined) {
    return older ?? newer;
  }
  return {
    sources: new Set([...older.sources, ...newer.sources]),
    editorUserIds: new Set(
      [...new Set([...older.editorUserIds, ...newer.editorUserIds])].slice(
        0,
        DOC_SYNC_CALLBACK_MAX_EDITORS
      )
    ),
    firstChangedAt: Math.min(older.firstChangedAt, newer.firstChangedAt),
    lastChangedAt: Math.max(older.lastChangedAt, newer.lastChangedAt),
  };
}
