import type { TranscriptSyncStore } from "../database/transcript-sync-store.js";
import { isAccountSourceHeld } from "../session/account-source-hold.js";
import type { SignedInUserIdentity } from "../util/user-identity.js";
import { readMaterializedSessionInstants } from "./materialized-session-instants.js";
import {
  isBatchMaterializedHarness,
  type TranscriptAccountHold,
  type TranscriptFileRef,
  type TranscriptFileStat,
  type TranscriptSyncClass,
} from "./transcript-sync-types.js";

export type TranscriptObserveDeps = {
  statFile: (path: string) => Promise<TranscriptFileStat | null>;
  hashPath: (path: string) => string;
  getComputeTargetId: () => string | null;
  getSyncIdentity?: () => SignedInUserIdentity | null;
  getAccountHold?: () => TranscriptAccountHold | null;
  now: () => string;
};

export async function observeTranscriptRef(
  deps: TranscriptObserveDeps,
  store: TranscriptSyncStore,
  ref: TranscriptFileRef,
  syncClass: TranscriptSyncClass
): Promise<void> {
  const fileStat = await deps.statFile(ref.sourcePath);
  const hold = deps.getAccountHold?.() ?? null;
  await store.observe({
    externalSessionId: ref.externalSessionId,
    fileKey: ref.fileKey,
    sourceHarness: ref.sourceHarness,
    sourcePath: ref.sourcePath,
    sourcePathHash: deps.hashPath(ref.sourcePath),
    mtimeMs: fileStat?.mtimeMs ?? null,
    size: fileStat?.size ?? null,
    syncClass,
    currentComputeTargetId: deps.getComputeTargetId(),
    signedInIdentity: deps.getSyncIdentity?.() ?? null,
    heldForAccount: await isTranscriptRefHeld(hold, ref, fileStat),
    now: deps.now(),
  });
}

export async function isTranscriptRefHeld(
  hold: TranscriptAccountHold | null,
  ref: { sourceHarness: string; sourcePath: string },
  fileStat: TranscriptFileStat | null
): Promise<boolean> {
  if (hold === null || !hold.isHeld(null)) {
    return false;
  }
  if (!isBatchMaterializedHarness(ref.sourceHarness)) {
    return isAccountSourceHeld(hold, {
      lastWrittenAtMs: fileStat?.mtimeMs ?? null,
      startedAtMs: fileStat?.birthtimeMs ?? null,
    });
  }
  const instants = await readMaterializedSessionInstants(ref.sourcePath);
  return isAccountSourceHeld(hold, {
    lastWrittenAtMs: instants?.lastAtMs ?? null,
    startedAtMs: instants?.startedAtMs ?? null,
  });
}
