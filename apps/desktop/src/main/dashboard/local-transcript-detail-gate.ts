import {
  TranscriptAvailability,
  type TranscriptAvailabilitySummary,
} from "@repo/api/src/types/desktop-transcripts";
import type { TranscriptSyncStore } from "../database/transcript-sync-store.js";
import {
  createLocalTranscriptResolverDeps,
  createMemoizedDiscover,
  type LocalTranscriptPathResolverDeps,
  listLocalTranscriptFileKeys,
} from "../transcript-sync/local-transcript-path-resolver.js";

let detailGatingResolver: {
  stateDir: string;
  deps: LocalTranscriptPathResolverDeps;
} | null = null;
let detailGatingTranscriptStore: TranscriptSyncStore | null = null;

function detailGatingTranscriptResolverDeps(
  store: TranscriptSyncStore | null,
  stateDir: string
): LocalTranscriptPathResolverDeps {
  detailGatingTranscriptStore = store;
  if (detailGatingResolver?.stateDir !== stateDir) {
    const base = createLocalTranscriptResolverDeps(
      () => detailGatingTranscriptStore,
      stateDir
    );
    detailGatingResolver = {
      stateDir,
      deps: {
        getStore: () => detailGatingTranscriptStore,
        discover: createMemoizedDiscover(base.discover),
      },
    };
  }
  return detailGatingResolver.deps;
}

export async function resolveLocalTranscriptSummaries(
  store: TranscriptSyncStore | null,
  externalSessionId: string,
  stateDir: string
): Promise<TranscriptAvailabilitySummary[] | null> {
  const fileKeys = await listLocalTranscriptFileKeys(
    detailGatingTranscriptResolverDeps(store, stateDir),
    externalSessionId
  );
  if (fileKeys.length === 0) {
    return null;
  }
  return fileKeys.map((fileKey) => ({
    fileKey,
    availability: TranscriptAvailability.Available,
    uploadedAt: null,
    permanentFailureReason: null,
  }));
}
