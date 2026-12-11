import { z } from "zod";

const PERSIST_VERSION = 2;

const FLUSH_INTERVAL_MS = 10_000;

export const MAX_SESSION_IDS_PER_SOURCE = 100_000;

export const MAX_CURSOR_SOURCES = 64;

export const MAX_CURSOR_PAYLOAD_BYTES = 16 * 1024 * 1024;

const persistedCursorsSchema = z
  .record(
    z.string(),
    z.object({
      fingerprint: z.string().nullable(),
      sessionIds: z.array(z.string()).max(MAX_SESSION_IDS_PER_SOURCE),
    })
  )
  .refine((cursors) => Object.keys(cursors).length <= MAX_CURSOR_SOURCES, {
    message: `more than ${MAX_CURSOR_SOURCES} cursor sources`,
  });

export type PersistedBatchResumeCursors = {
  version: number;
  cursors: string;
};

export type BatchResumeCursorStore = {
  byteLength: () => Promise<number | null>;
  read: () => Promise<PersistedBatchResumeCursors | null>;
  write: (payload: PersistedBatchResumeCursors) => Promise<void>;
};

export type BatchResumeCursorsOptions = {
  store?: BatchResumeCursorStore;
  log?: (message: string) => void;
  now?: () => number;
};

type CursorEntry = {
  fingerprint: string | null;
  ids: Set<string>;
};

export class BatchResumeCursors {
  private readonly bySource = new Map<string, CursorEntry>();
  private readonly awaitingValidation = new Set<string>();
  private loggedFlushFailure = false;
  private loggedOversizedPayload = false;
  private readonly store: BatchResumeCursorStore | null;
  private readonly log: (message: string) => void;
  private readonly now: () => number;
  private loadPromise: Promise<void> | null = null;
  private flushChain: Promise<void> = Promise.resolve();
  private dirty = false;
  private lastFlushAt: number;

  constructor(options: BatchResumeCursorsOptions = {}) {
    this.store = options.store ?? null;
    this.log = options.log ?? (() => undefined);
    this.now = options.now ?? Date.now;
    this.lastFlushAt = this.now();
  }

  async isImported(
    key: string,
    source: string,
    sessionId: string,
    currentFingerprint: string | null
  ): Promise<boolean> {
    await this.ensureLoaded();
    const mapKey = cursorKey(key, source);
    this.validateEntry(mapKey, currentFingerprint);
    return this.bySource.get(mapKey)?.ids.has(sessionId) === true;
  }

  async noteImported(
    key: string,
    source: string,
    sessionId: string,
    currentFingerprint: string | null
  ): Promise<void> {
    await this.ensureLoaded();
    const mapKey = cursorKey(key, source);
    this.validateEntry(mapKey, currentFingerprint);
    const entry = this.bySource.get(mapKey);
    if (!entry) {
      this.bySource.set(mapKey, {
        fingerprint: currentFingerprint,
        ids: new Set([sessionId]),
      });
      this.dirty = true;
      await this.flushIfDue();
      return;
    }
    if (entry.ids.size >= MAX_SESSION_IDS_PER_SOURCE) {
      return;
    }
    entry.ids.add(sessionId);
    this.dirty = true;
    await this.flushIfDue();
  }

  private validateEntry(
    mapKey: string,
    currentFingerprint: string | null
  ): void {
    const loadedFromDisk = this.awaitingValidation.delete(mapKey);
    const entry = this.bySource.get(mapKey);
    if (!entry) {
      return;
    }
    const provenUnmoved = loadedFromDisk
      ? entry.fingerprint !== null && entry.fingerprint === currentFingerprint
      : entry.fingerprint === currentFingerprint;
    if (provenUnmoved) {
      return;
    }
    this.bySource.delete(mapKey);
    this.dirty = true;
  }

  async forget(key: string, source: string): Promise<void> {
    await this.ensureLoaded();
    const mapKey = cursorKey(key, source);
    this.awaitingValidation.delete(mapKey);
    if (!this.bySource.delete(mapKey)) {
      return;
    }
    this.dirty = true;
    await this.flush();
  }

  clear(): void {
    if (this.store !== null && this.dirty) {
      return;
    }
    this.bySource.clear();
    this.awaitingValidation.clear();
    this.loadPromise = null;
    this.dirty = false;
  }

  flush(): Promise<void> {
    const payload = this.takeDirtyPayload();
    if (payload === null) {
      return this.flushChain;
    }
    this.flushChain = this.flushChain.then(() => this.writePayload(payload));
    return this.flushChain;
  }

  async size(): Promise<number> {
    await this.ensureLoaded();
    return this.bySource.size;
  }

  async isSaturated(key: string, source: string): Promise<boolean> {
    await this.ensureLoaded();
    const entry = this.bySource.get(cursorKey(key, source));
    return (entry?.ids.size ?? 0) >= MAX_SESSION_IDS_PER_SOURCE;
  }

  private flushIfDue(): Promise<void> {
    if (this.now() - this.lastFlushAt >= FLUSH_INTERVAL_MS) {
      return this.flush();
    }
    return Promise.resolve();
  }

  private ensureLoaded(): Promise<void> {
    this.loadPromise ??= this.load();
    return this.loadPromise;
  }

  private async load(): Promise<void> {
    const store = this.store;
    if (!store) {
      return;
    }
    const payload = await this.readPersisted(store);
    if (payload === null) {
      return;
    }
    if (payload.version !== PERSIST_VERSION) {
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(payload.cursors);
    } catch (error) {
      this.log(
        `collector batch resume cursor unreadable: ${errorText(error)}; resuming without it (the store's prefix is replayed once)`
      );
      return;
    }
    const validated = persistedCursorsSchema.safeParse(parsed);
    if (!validated.success) {
      this.log(
        `collector batch resume cursor invalid: ${validated.error.message}; resuming without it (the store's prefix is replayed once)`
      );
      return;
    }
    for (const [key, entry] of Object.entries(validated.data)) {
      this.bySource.set(key, {
        fingerprint: entry.fingerprint,
        ids: new Set(entry.sessionIds),
      });
      this.awaitingValidation.add(key);
    }
  }

  private async readPersisted(
    store: BatchResumeCursorStore
  ): Promise<PersistedBatchResumeCursors | null> {
    try {
      const bytes = await store.byteLength();
      if (bytes === null) {
        return null;
      }
      if (bytes > MAX_CURSOR_PAYLOAD_BYTES) {
        this.log(
          `collector batch resume cursor oversized: ${bytes} bytes exceeds the ${MAX_CURSOR_PAYLOAD_BYTES}-byte ceiling; resuming without it (the store's prefix is replayed once)`
        );
        return null;
      }
      return await store.read();
    } catch (error) {
      this.log(
        `collector batch resume cursor unreadable: ${errorText(error)}; resuming without it (the store's prefix is replayed once, and durable resume stays off until the read succeeds)`
      );
      return null;
    }
  }

  private takeDirtyPayload(): PersistedBatchResumeCursors | null {
    if (!(this.store && this.dirty)) {
      return null;
    }
    const cursors = Object.fromEntries(
      [...this.bySource].map(([key, entry]) => [
        key,
        { fingerprint: entry.fingerprint, sessionIds: [...entry.ids] },
      ])
    );
    this.dirty = false;
    return {
      version: PERSIST_VERSION,
      cursors: JSON.stringify(cursors),
    };
  }

  private async writePayload(
    payload: PersistedBatchResumeCursors
  ): Promise<void> {
    const store = this.store;
    if (!store) {
      return;
    }
    if (this.isOverBudget(payload)) {
      return;
    }
    try {
      await store.write(payload);
      this.lastFlushAt = this.now();
    } catch (error) {
      this.dirty = true;
      this.lastFlushAt = this.now();
      if (!this.loggedFlushFailure) {
        this.loggedFlushFailure = true;
        this.log(
          `collector batch resume cursor flush failed: ${errorText(error)}; the pass stays correct in memory and retries the write (further flush failures for this run are not repeated)`
        );
      }
    }
  }

  private isOverBudget(payload: PersistedBatchResumeCursors): boolean {
    const bytes = Buffer.byteLength(payload.cursors, "utf8");
    if (bytes <= MAX_CURSOR_PAYLOAD_BYTES) {
      return false;
    }
    this.dirty = true;
    this.lastFlushAt = this.now();
    if (!this.loggedOversizedPayload) {
      this.loggedOversizedPayload = true;
      this.log(
        `collector batch resume cursor oversized: produced ${bytes} bytes, above the ${MAX_CURSOR_PAYLOAD_BYTES}-byte ceiling; not persisted (the pass stays correct in memory and the store's prefix is replayed once)`
      );
    }
    return true;
  }
}

function cursorKey(key: string, source: string): string {
  return `${key} ${source}`;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
