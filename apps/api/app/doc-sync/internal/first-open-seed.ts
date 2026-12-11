import { log } from "@repo/observability/log";
import { FirstOpenSeedState } from "@repo/realtime-contract/doc-sync-internal";
import { generateDocumentRoomId } from "@repo/realtime-contract/document-room";
import { isTimeoutError, withTimeout } from "@/lib/with-timeout";
import { scheduleFullReanchorAfterSeed } from "../../comments/service/document-anchors/seed-reanchor";
import { documentVersionService } from "../../documents/document-version-service";
import { docSyncInternalClient } from "./internal-client";

export type FirstOpenSeedDocument = {
  organizationId: string;
  slug: string;
  documentId: string;
};

export async function seedLatestVersionOnFirstOpen(
  { organizationId, slug, documentId }: FirstOpenSeedDocument,
  now: () => number = Date.now
): Promise<FirstOpenSeedOutcome> {
  const deadline = now() + DOC_SYNC_FIRST_OPEN_SEED_TIMEOUT_MS;
  const timeLeft = () => Math.max(0, deadline - now());
  try {
    const roomId = generateDocumentRoomId(organizationId, slug);
    const client = docSyncInternalClient();
    const probe = await client.probeFirstOpenSeed(roomId, {
      timeoutMs: timeLeft(),
    });
    if (probe.ok && probe.value.state !== FirstOpenSeedState.NeedsSeed) {
      return FirstOpenSeedOutcome.Confirmed;
    }
    const latest = await readLatestVersion(documentId, timeLeft());
    if (latest === LATEST_VERSION_TIMED_OUT) {
      return FirstOpenSeedOutcome.Unconfirmed;
    }
    if (!latest?.content?.trim()) {
      return FirstOpenSeedOutcome.Confirmed;
    }
    const timeoutMs = timeLeft();
    if (!probe.ok || timeoutMs === 0) {
      return FirstOpenSeedOutcome.Unconfirmed;
    }
    const applied = await client.seedIfNeverStored(
      roomId,
      { markdown: latest.content, version: latest.version },
      { timeoutMs }
    );
    scheduleFullReanchorAfterSeed(
      { organizationId, artifactId: documentId },
      applied
    );
    return applied.ok
      ? FirstOpenSeedOutcome.Confirmed
      : FirstOpenSeedOutcome.Unconfirmed;
  } catch (error) {
    log.error("Doc sync first-open seed failed", {
      event: DOC_SYNC_FIRST_OPEN_SEED_FAILED_EVENT,
      organizationId,
      documentId,
      code: error instanceof Error ? error.name : typeof error,
    });
    return FirstOpenSeedOutcome.Unconfirmed;
  }
}

export const FirstOpenSeedOutcome = {
  Confirmed: "confirmed",
  Unconfirmed: "unconfirmed",
} as const;
export type FirstOpenSeedOutcome =
  (typeof FirstOpenSeedOutcome)[keyof typeof FirstOpenSeedOutcome];

export const DOC_SYNC_FIRST_OPEN_SEED_TIMEOUT_MS = 3000;

export const DOC_SYNC_FIRST_OPEN_SEED_FAILED_EVENT =
  "doc_sync.first_open_seed_failed";

const LATEST_VERSION_READ_LABEL = "Doc sync first-open latest version read";

const LATEST_VERSION_TIMED_OUT = Symbol("latest version read timed out");

type LatestVersion = Awaited<
  ReturnType<typeof documentVersionService.getLatest>
>;

function readLatestVersion(
  documentId: string,
  timeoutMs: number
): Promise<LatestVersion | typeof LATEST_VERSION_TIMED_OUT> {
  if (timeoutMs === 0) {
    return Promise.resolve(LATEST_VERSION_TIMED_OUT);
  }
  return withTimeout(
    documentVersionService.getLatest(documentId),
    timeoutMs,
    LATEST_VERSION_READ_LABEL
  ).catch((error: unknown) => {
    if (isTimeoutError(error, LATEST_VERSION_READ_LABEL)) {
      return LATEST_VERSION_TIMED_OUT;
    }
    throw error;
  });
}
