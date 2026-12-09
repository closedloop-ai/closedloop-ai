import type {
  SeedVersionMode,
  SeedVersionResponse,
} from "@repo/realtime-contract/doc-sync-internal";
import { generateDocumentRoomId } from "@repo/realtime-contract/document-room";
import {
  type DocSyncCallResult,
  docSyncInternalClient,
} from "./internal-client";

export type LiveDocumentPublish = {
  document: { organizationId: string; slug: string };
  content: string;
  version: number;
  mode?: SeedVersionMode;
};

export function publishVersionToLiveDocument({
  document,
  content,
  version,
  mode,
}: LiveDocumentPublish): Promise<DocSyncCallResult<SeedVersionResponse>> {
  return docSyncInternalClient().seedVersion(
    generateDocumentRoomId(document.organizationId, document.slug),
    {
      markdown: content,
      version,
      ...(mode === undefined ? {} : { mode }),
    }
  );
}
