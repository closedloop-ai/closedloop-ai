import type { Document } from "@repo/api/src/types/document";
import { waitUntil } from "@vercel/functions";
import { createDbFanoutLimiter } from "@/lib/db-fanout";
import { scheduleLogFlushAfter } from "@/lib/route-utils";
import { drainDeleteDocumentRequest } from "../doc-sync/internal/delete-document-drain";
import { drainPublishLatestForArtifact } from "../doc-sync/internal/publish-latest-drain";
import { emitDocumentVersionPublished } from "./version-published-signal";

export async function resetDocumentRoom(document: PublishedDocument) {
  const reset = startDocumentRoomReset(document);
  await reset.settled;
  scheduleLogFlushAfter(reset.signalled);
}

export function resetMergedDocumentRoom(document: PublishedDocument) {
  waitUntil(startDocumentRoomReset(document).signalled);
}

export function deleteDocumentRoom(organizationId: string, slug: string) {
  waitUntil(
    deleteDrainLimiter(() => drainDeleteDocumentRequest(organizationId, slug))
  );
}

type PublishedDocument = Pick<
  Document,
  "id" | "organizationId" | "slug" | "latestVersion"
>;

function startDocumentRoomReset(document: PublishedDocument): {
  settled: Promise<void>;
  signalled: Promise<void>;
} {
  const settled = drainPublishLatestForArtifact(document.id).then(
    ignoreOutcome,
    ignoreOutcome
  );
  const signalled = settled.then(() =>
    emitDocumentVersionPublished({
      organizationId: document.organizationId,
      documentId: document.id,
      version: document.latestVersion,
    })
  );
  return { settled, signalled };
}

const deleteDrainLimiter = createDbFanoutLimiter();

function ignoreOutcome(): void {}
