import { isTransactionOrigin, type onChangePayload } from "@hocuspocus/server";
import { DOCUMENT_FRAGMENT_FIELD } from "@repo/document-schema/collaboration-field";
import {
  DOC_SYNC_CALLBACK_MAX_MENTIONS,
  type DocSyncMention,
  DocSyncMentionKind,
  docSyncCallbackIdSchema,
} from "@repo/realtime-contract/doc-sync-internal";
import type { Doc } from "yjs";
import { docSyncConnectionContextSchema } from "../auth/connection-hooks";
import { currentMentions } from "./mentions";

export function createMentionAttribution() {
  const documents = new Map<
    string,
    {
      baseline: Set<string>;
      pending: Map<string, string>;
    }
  >();
  return {
    loaded(documentName: string, document: Doc) {
      documents.set(documentName, {
        baseline: userMentionIds(document),
        pending: new Map(),
      });
    },
    changed(
      payload: Pick<
        onChangePayload,
        "documentName" | "document" | "context" | "transactionOrigin"
      >
    ) {
      const current = userMentionIds(payload.document);
      const state = documents.get(payload.documentName);
      if (!state) {
        documents.set(payload.documentName, {
          baseline: current,
          pending: new Map(),
        });
        return;
      }
      const actor = connectionActor(payload);
      if (actor) {
        for (const id of current) {
          if (
            !(state.baseline.has(id) || state.pending.has(id)) &&
            state.pending.size < DOC_SYNC_CALLBACK_MAX_MENTIONS
          ) {
            state.pending.set(id, actor);
          }
        }
      }
      state.baseline = current;
    },
    take(documentName: string): ReadonlyMap<string, string> {
      const state = documents.get(documentName);
      if (!state) {
        return new Map();
      }
      const pending = state.pending;
      state.pending = new Map();
      return pending;
    },
    forget(documentName: string) {
      documents.delete(documentName);
    },
  };
}

export function mergeMentionActors(
  older: ReadonlyMap<string, string> | undefined,
  newer: ReadonlyMap<string, string>
): ReadonlyMap<string, string> {
  return new Map(
    [...(older ?? []), ...[...newer].filter(([id]) => !older?.has(id))].slice(
      0,
      DOC_SYNC_CALLBACK_MAX_MENTIONS
    )
  );
}

export function attributedMentions(
  mentions: readonly DocSyncMention[],
  actors: ReadonlyMap<string, string>,
  editors: readonly string[]
): DocSyncMention[] {
  return mentions.map((mention) => {
    const actor =
      mention.kind === DocSyncMentionKind.User
        ? actors.get(mention.id)
        : undefined;
    const actorIndex = actor === undefined ? -1 : editors.indexOf(actor);
    return actorIndex < 0 ? mention : { ...mention, actorIndex };
  });
}

function userMentionIds(document: Doc): Set<string> {
  return new Set(
    currentMentions(
      document.getXmlFragment(DOCUMENT_FRAGMENT_FIELD),
      Number.MAX_SAFE_INTEGER
    )
      .mentions.filter((mention) => mention.kind === DocSyncMentionKind.User)
      .map((mention) => mention.id)
  );
}

function connectionActor(
  payload: Pick<onChangePayload, "context" | "transactionOrigin">
): string | undefined {
  if (
    !(
      isTransactionOrigin(payload.transactionOrigin) &&
      payload.transactionOrigin.source === "connection"
    )
  ) {
    return;
  }
  const userId = docSyncConnectionContextSchema.safeParse(payload.context).data
    ?.userId;
  return docSyncCallbackIdSchema.safeParse(userId).data;
}
