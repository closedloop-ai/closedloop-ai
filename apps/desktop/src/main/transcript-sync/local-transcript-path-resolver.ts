import type { TranscriptFileRef } from "./transcript-sync-types.js";

export type FingerprintLookup = {
  get(
    externalSessionId: string,
    fileKey: string
  ): Promise<{ sourcePath: string } | null>;
};

export type LocalTranscriptPathResolverDeps = {
  getStore: () => FingerprintLookup | null;
  discover: () => Promise<readonly TranscriptFileRef[]>;
};

export function createLocalTranscriptResolverDeps(
  getStore: () => FingerprintLookup | null,
  stateDir?: string
): LocalTranscriptPathResolverDeps {
  return {
    getStore,
    discover: async () => {
      if (stateDir === undefined) {
        const module = await import("./transcript-discovery.js");
        return module.discoverTranscriptFiles();
      }
      const [discoveryModule, materializedModule] = await Promise.all([
        import("./transcript-discovery.js"),
        import("./opencode-materialized-discovery.js"),
      ]);
      return discoveryModule.discoverTranscriptFiles({
        listOpencodeMaterializedFiles: () =>
          materializedModule.listOpencodeMaterializedFiles(stateDir),
      });
    },
  };
}

export async function resolveLocalTranscriptPath(
  deps: LocalTranscriptPathResolverDeps,
  externalSessionId: string,
  fileKey: string
): Promise<string | null> {
  const store = deps.getStore();
  if (store) {
    try {
      const fingerprint = await store.get(externalSessionId, fileKey);
      if (fingerprint?.sourcePath) {
        return fingerprint.sourcePath;
      }
    } catch {}
  }

  try {
    const refs = await deps.discover();
    const match = refs.find(
      (ref) =>
        ref.externalSessionId === externalSessionId && ref.fileKey === fileKey
    );
    return match?.sourcePath ?? null;
  } catch {
    return null;
  }
}

const MAIN_TRANSCRIPT_FILE_KEY = "main";

export async function listLocalTranscriptFileKeys(
  deps: LocalTranscriptPathResolverDeps,
  externalSessionId: string
): Promise<string[]> {
  const discovered = new Set<string>();
  try {
    for (const ref of await deps.discover()) {
      if (ref.externalSessionId === externalSessionId) {
        discovered.add(ref.fileKey);
      }
    }
  } catch {}

  if (!discovered.has(MAIN_TRANSCRIPT_FILE_KEY)) {
    const store = deps.getStore();
    if (store) {
      try {
        const fingerprint = await store.get(
          externalSessionId,
          MAIN_TRANSCRIPT_FILE_KEY
        );
        if (fingerprint?.sourcePath) {
          discovered.add(MAIN_TRANSCRIPT_FILE_KEY);
        }
      } catch {}
    }
  }

  const sidechains = [...discovered]
    .filter((fileKey) => fileKey !== MAIN_TRANSCRIPT_FILE_KEY)
    .sort((left, right) =>
      left.localeCompare(right, undefined, {
        numeric: true,
        sensitivity: "base",
      })
    );
  return discovered.has(MAIN_TRANSCRIPT_FILE_KEY)
    ? [MAIN_TRANSCRIPT_FILE_KEY, ...sidechains]
    : sidechains;
}

export const DISCOVERY_MEMO_TTL_MS = 30_000;

export function createMemoizedDiscover(
  discover: () => Promise<readonly TranscriptFileRef[]>,
  options: { ttlMs?: number; now?: () => number } = {}
): () => Promise<readonly TranscriptFileRef[]> {
  const ttlMs = options.ttlMs ?? DISCOVERY_MEMO_TTL_MS;
  const now = options.now ?? Date.now;
  let cached: { at: number; refs: readonly TranscriptFileRef[] } | null = null;
  let inFlight: Promise<readonly TranscriptFileRef[]> | null = null;

  return () => {
    if (cached && now() - cached.at < ttlMs) {
      return Promise.resolve(cached.refs);
    }
    if (inFlight) {
      return inFlight;
    }
    const pending = discover()
      .then((refs) => {
        cached = { at: now(), refs };
        return refs;
      })
      .finally(() => {
        inFlight = null;
      });
    inFlight = pending;
    return pending;
  };
}
