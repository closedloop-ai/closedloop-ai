import path from "node:path";
import { TranscriptSyncClass } from "../../shared/transcript-sync-status-contract.js";
import type { TranscriptSyncStore } from "../database/transcript-sync-store.js";
import {
  observeTranscriptRef,
  type TranscriptObserveDeps,
} from "./transcript-observe.js";
import type { TranscriptSyncServiceOptions } from "./transcript-sync-options.js";
import { TranscriptSourceHarness } from "./transcript-sync-types.js";

export type TranscriptSidecarSweepDeps = {
  opts: TranscriptSyncServiceOptions;
  observe: TranscriptObserveDeps;
  tierAllowsSync: () => boolean;
  log: (message: string) => void;
  drainOnce: () => Promise<void>;
};

export async function enqueueChangedClaudeSidecars(
  deps: TranscriptSidecarSweepDeps,
  externalSessionId: string,
  mainTranscriptPath: string
): Promise<void> {
  const listSubagentRefs = deps.opts.listSubagentRefs;
  if (!(listSubagentRefs && deps.tierAllowsSync())) {
    return;
  }
  const store = deps.opts.getStore();
  if (!store) {
    return;
  }
  if (path.basename(mainTranscriptPath, ".jsonl") !== externalSessionId) {
    deps.log("transcript sidecar sweep rejected session/path mismatch");
    return;
  }
  let refs: Array<{ fileKey: string; sourcePath: string }>;
  try {
    refs = await listSubagentRefs(mainTranscriptPath);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    deps.log(`transcript subagent enumeration failed: ${message}`);
    return;
  }
  let observedAny = false;
  for (const ref of refs) {
    try {
      const observed = await observeChangedSidecar(
        deps,
        store,
        externalSessionId,
        ref
      );
      observedAny = observedAny || observed;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      deps.log(`transcript sidecar ${ref.fileKey} skipped: ${message}`);
    }
  }
  if (observedAny) {
    await deps.drainOnce();
  }
}

async function observeChangedSidecar(
  deps: TranscriptSidecarSweepDeps,
  store: TranscriptSyncStore,
  externalSessionId: string,
  ref: { fileKey: string; sourcePath: string }
): Promise<boolean> {
  const trustedPath = deps.opts.resolveTrustedTranscriptPath(ref.sourcePath);
  if (trustedPath === null) {
    return false;
  }
  const [stat, row] = await Promise.all([
    deps.opts.statFile(trustedPath),
    store.get(externalSessionId, ref.fileKey),
  ]);
  const unchanged =
    stat !== null &&
    row !== null &&
    row.lastSize === stat.size &&
    row.lastMtimeMs === stat.mtimeMs;
  if (unchanged) {
    return false;
  }
  await observeTranscriptRef(
    deps.observe,
    store,
    {
      externalSessionId,
      fileKey: ref.fileKey,
      sourceHarness: TranscriptSourceHarness.Claude,
      sourcePath: trustedPath,
    },
    TranscriptSyncClass.Live
  );
  return true;
}
