import type {
  IngestStorePort,
  IngestStoreProvider,
  IngestStoreSnapshot,
} from "../src/main/collectors/engine/ingest-store-port.js";

export type MemoryIngestStore = IngestStorePort & {
  peek(): IngestStoreSnapshot | null;
  seed(snapshot: IngestStoreSnapshot | null): void;
  saveCount(): number;
  failWrites(failing: boolean): void;
};

export function createMemoryIngestStore(
  initial: IngestStoreSnapshot | null = null
): MemoryIngestStore {
  let snapshot = initial;
  let saves = 0;
  let failing = false;
  return {
    get hydrated(): IngestStoreSnapshot | null {
      return snapshot;
    },
    save(next: IngestStoreSnapshot): Promise<boolean> {
      if (failing) {
        return Promise.resolve(false);
      }
      saves += 1;
      snapshot = JSON.parse(JSON.stringify(next)) as IngestStoreSnapshot;
      return Promise.resolve(true);
    },
    peek: () => snapshot,
    seed: (next) => {
      snapshot = next;
    },
    saveCount: () => saves,
    failWrites: (next) => {
      failing = next;
    },
  };
}

export function createFailingIngestStore(): IngestStorePort & {
  attempts(): number;
} {
  let attempts = 0;
  return {
    hydrated: null,
    save(): Promise<boolean> {
      attempts += 1;
      throw new Error("ingest store write refused");
    },
    attempts: () => attempts,
  };
}

export type MemoryIngestStoreProvider = {
  provider: IngestStoreProvider;
  catchupCache(cacheName: string): MemoryIngestStore;
  parseQuarantine(cacheName: string): MemoryIngestStore;
  codexLinkage(): MemoryIngestStore;
};

export function createMemoryIngestStoreProvider(): MemoryIngestStoreProvider {
  const stores = new Map<string, MemoryIngestStore>();
  const open = (key: string): MemoryIngestStore => {
    const existing = stores.get(key);
    if (existing) {
      return existing;
    }
    const store = createMemoryIngestStore();
    stores.set(key, store);
    return store;
  };
  const catchupCache = (cacheName: string) =>
    open(`catchup-cache:${cacheName}`);
  const parseQuarantine = (cacheName: string) =>
    open(`parse-quarantine:${cacheName}`);
  const codexLinkage = () => open("codex-linkage");
  return {
    provider: { catchupCache, parseQuarantine, codexLinkage },
    catchupCache,
    parseQuarantine,
    codexLinkage,
  };
}
