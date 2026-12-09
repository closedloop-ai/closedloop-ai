import { HocuspocusProvider } from "@hocuspocus/provider";
import { DOCUMENT_FRAGMENT_FIELD } from "@repo/document-schema/collaboration-field";
import {
  type DocumentTextSnapshot,
  documentTextSnapshot,
} from "@repo/document-schema/comment-anchor";
import { Doc } from "yjs";

const SYNC_TIMEOUT_MS = 30_000;

export type DocSyncDocumentWitness = {
  snapshot: () => DocumentTextSnapshot;
  close: () => void;
};

export function connectDocSyncDocumentWitness(options: {
  url: string;
  room: string;
  token: string;
}): Promise<DocSyncDocumentWitness> {
  const document = new Doc();
  return new Promise((resolve, reject) => {
    let settled = false;
    const close = () => {
      provider.configuration.websocketProvider.destroy();
      provider.destroy();
      document.destroy();
    };
    const fail = (error: Error) => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      close();
      reject(error);
    };
    const provider = new HocuspocusProvider({
      url: options.url,
      name: options.room,
      token: options.token,
      document,
      onAuthenticationFailed: ({ reason }) =>
        fail(new Error(`doc-sync refused the witness token: ${reason}`)),
      onSynced: () => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimeout(timer);
        resolve({
          snapshot: () =>
            documentTextSnapshot(
              document.getXmlFragment(DOCUMENT_FRAGMENT_FIELD)
            ),
          close,
        });
      },
    });
    const timer = setTimeout(
      () =>
        fail(
          new Error(
            `doc-sync witness did not sync ${options.room} within ${SYNC_TIMEOUT_MS} ms`
          )
        ),
      SYNC_TIMEOUT_MS
    );
  });
}
