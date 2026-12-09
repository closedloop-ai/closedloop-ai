import type {
  IngestStorePort,
  IngestStoreProvider,
  IngestStoreSnapshot,
} from "../collectors/engine/ingest-store-port.js";

export type IngestStoreDatabase = {
  collectorIngestStores: {
    loadAll(): Promise<
      { storeKey: string; formatVersion: number; payload: string }[]
    >;
    save(
      storeKey: string,
      formatVersion: number,
      payload: string
    ): Promise<unknown>;
  };
};

export type IngestStoreProviderInput = {
  database: IngestStoreDatabase;
  log: (message: string) => void;
};

function catchupCacheKey(cacheName: string): string {
  return `catchup-cache:${cacheName}`;
}

function parseQuarantineKey(cacheName: string): string {
  return `parse-quarantine:${cacheName}`;
}

const CODEX_LINKAGE_KEY = "codex-linkage";

function decodeSnapshot(
  row: { formatVersion: number; payload: string },
  log: (message: string) => void,
  storeKey: string
): IngestStoreSnapshot | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(row.payload);
  } catch (error) {
    log(
      `ingest store ${storeKey}: unreadable payload, starting empty: ${error instanceof Error ? error.message : String(error)}`
    );
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    log(`ingest store ${storeKey}: payload is not an object, starting empty`);
    return null;
  }
  return {
    version: row.formatVersion,
    entries: parsed as Record<string, unknown>,
  };
}

export async function resolveIngestStoreProvider(
  input: IngestStoreProviderInput
): Promise<IngestStoreProvider> {
  const hydrated = new Map<string, IngestStoreSnapshot>();
  try {
    for (const row of await input.database.collectorIngestStores.loadAll()) {
      const snapshot = decodeSnapshot(row, input.log, row.storeKey);
      if (snapshot) {
        hydrated.set(row.storeKey, snapshot);
      }
    }
  } catch (error) {
    input.log(
      `ingest store hydrate failed, every store starts empty: ${error instanceof Error ? error.message : String(error)}`
    );
  }

  const ports = new Map<string, IngestStorePort>();
  const open = (storeKey: string): IngestStorePort => {
    const existing = ports.get(storeKey);
    if (existing) {
      return existing;
    }
    const port: IngestStorePort = {
      get hydrated(): IngestStoreSnapshot | null {
        const snapshot = hydrated.get(storeKey) ?? null;
        hydrated.delete(storeKey);
        return snapshot;
      },
      save(snapshot: IngestStoreSnapshot): Promise<boolean> {
        const payload = JSON.stringify(snapshot.entries);
        return input.database.collectorIngestStores
          .save(storeKey, snapshot.version, payload)
          .then(() => {
            hydrated.delete(storeKey);
            return true;
          })
          .catch((error: unknown) => {
            input.log(
              `ingest store ${storeKey}: write failed: ${error instanceof Error ? error.message : String(error)}`
            );
            return false;
          });
      },
    };
    ports.set(storeKey, port);
    return port;
  };

  return {
    catchupCache: (cacheName) => open(catchupCacheKey(cacheName)),
    parseQuarantine: (cacheName) => open(parseQuarantineKey(cacheName)),
    codexLinkage: () => open(CODEX_LINKAGE_KEY),
  };
}
