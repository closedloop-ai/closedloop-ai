import { stat } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import type { Config } from "@libsql/client";
import { PrismaLibSql } from "@prisma/adapter-libsql";
import {
  createStorageExhaustionTally,
  type StorageExhaustionHealth,
} from "../../shared/storage-exhaustion.js";
import { WalProbeAnomalyReason } from "../telemetry/telemetry-protocol.js";
import {
  connectionPragmaStatements,
  DEFAULT_READER_POOL_SIZE,
  IDLE_SHRINK_MEMORY_INTERVAL_MS,
  SQLITE_DEFAULT_PAGE_SIZE_BYTES,
  SQLITE_PAGE_SIZE_SQL,
  SQLITE_SHRINK_MEMORY_SQL,
  WAL_FILE_HEADER_BYTES,
  WAL_FRAME_HEADER_BYTES,
  WAL_TRUNCATE_CHECKPOINT_SQL,
  WAL_TRUNCATE_FRAME_CEILING,
  WAL_TRUNCATE_INTERVAL_MS,
  WAL_TRUNCATE_WRITE_COUNT,
} from "./connection-pragmas.js";
import { PrismaClient } from "./generated/client.js";
import {
  wrapRawCoercion,
  wrapWriterActivity,
} from "./prisma-client-proxies.js";
import {
  type CapturedStatement,
  hasStatementObserver,
  isThenable,
  type StatementObservers,
  withStatementSpy,
} from "./prisma-statement-observers.js";
import type { WriteQueueRunOptions } from "./write-queue.js";

export type WriteSerializer = {
  run<T>(
    fn: () => Promise<T>,
    token?: string,
    opts?: WriteQueueRunOptions
  ): Promise<T>;
};

type ReadDelegateMethod =
  | "findFirst"
  | "findFirstOrThrow"
  | "findMany"
  | "findUnique"
  | "findUniqueOrThrow"
  | "aggregate"
  | "count"
  | "groupBy";

type ReadDelegate<TDelegate> = Pick<
  TDelegate,
  Extract<keyof TDelegate, ReadDelegateMethod>
>;

export type DesktopPrismaReader = {
  [K in keyof PrismaClient as K extends string
    ? K extends `$${string}`
      ? never
      : K
    : never]: ReadDelegate<PrismaClient[K]>;
} & Pick<PrismaClient, "$queryRaw" | "$queryRawUnsafe">;

export type DesktopPrismaReadClient = DesktopPrismaReader & {
  $transaction<T>(fn: (tx: DesktopPrismaReader) => Promise<T>): Promise<T>;
};

export type DesktopPrisma = {
  readonly client: DesktopPrismaReader;
  write<T>(
    fn: (client: PrismaClient) => Promise<T>,
    token?: string,
    opts?: WriteQueueRunOptions
  ): Promise<T>;
  read<T>(fn: (client: DesktopPrismaReadClient) => Promise<T>): Promise<T>;
  readWalProbeHealth(): WalProbeHealth;
  readStorageExhaustionHealth(): StorageExhaustionHealth;
  shrinkMemory(): Promise<void>;
  disconnect(): Promise<void>;
};

export type DbHostPrisma = Pick<DesktopPrisma, "client">;

type AssertTrue<T extends true> = T;
type DelegateHasNoMutations<TDelegate> =
  Extract<
    keyof TDelegate,
    | "create"
    | "createMany"
    | "update"
    | "updateMany"
    | "upsert"
    | "delete"
    | "deleteMany"
  > extends never
    ? true
    : false;
export type _DesktopPrismaReaderIsReadOnly = AssertTrue<
  DelegateHasNoMutations<DesktopPrismaReader["packCatalog"]>
>;

const TRANSACTION_MAX_WAIT_MS = 30_000;
export const TRANSACTION_TIMEOUT_MS = 120_000;

const DEFAULT_READER_RECYCLE_INTERVAL_MS = 30_000;

async function openPrismaConnection(
  config: Config,
  role: "writer" | "reader",
  observers: StatementObservers = {}
): Promise<PrismaClient> {
  const factory = new PrismaLibSql(config);
  const client = new PrismaClient({
    adapter: hasStatementObserver(observers)
      ? withStatementSpy(factory, observers)
      : factory,
    transactionOptions: {
      maxWait: TRANSACTION_MAX_WAIT_MS,
      timeout: TRANSACTION_TIMEOUT_MS,
    },
  });
  for (const statement of connectionPragmaStatements(role)) {
    await client.$executeRawUnsafe(statement);
  }
  return client;
}

function asReadClient(raw: PrismaClient): DesktopPrismaReadClient {
  return wrapRawCoercion(raw) as DesktopPrismaReadClient;
}

export type CreateDesktopPrismaOptions = {
  readerPoolSize?: number;
  readerRecycleIntervalMs?: number;
  idleShrinkIntervalMs?: number;
  onShrinkMemory?: (shrunk: number) => void;
  onStatement?: (statement: CapturedStatement) => void;
  onStatementSettled?: (sql: string, durationMs: number) => void;
  onReaderRecycle?: (slot: number) => void;
  now?: () => number;
  onWalTruncate?: () => void;
  onWalMaintenanceSettled?: () => void;
  probeWalFrames?: () => number | Promise<number>;
};

export async function createDesktopPrisma(
  config: Config,
  queue: WriteSerializer,
  options?: CreateDesktopPrismaOptions
): Promise<DesktopPrisma> {
  const opened: PrismaClient[] = [];
  const observers: StatementObservers = {
    onStatement: options?.onStatement,
    onStatementSettled: options?.onStatementSettled,
  };
  const open = async (role: "writer" | "reader"): Promise<PrismaClient> => {
    const client = await openPrismaConnection(config, role, observers);
    opened.push(client);
    return client;
  };

  try {
    const writerRaw = await open("writer");
    const writer = wrapRawCoercion(writerRaw);

    const poolSize = Math.max(
      1,
      options?.readerPoolSize ?? DEFAULT_READER_POOL_SIZE
    );
    const readerRaws: PrismaClient[] = [];
    for (let i = 0; i < poolSize; i++) {
      readerRaws.push(await open("reader"));
    }
    const readers = readerRaws.map(asReadClient);
    let readerCursor = 0;

    const inFlight = new Array<number>(poolSize).fill(0);
    const recycleIntervalMs =
      options?.readerRecycleIntervalMs ?? DEFAULT_READER_RECYCLE_INTERVAL_MS;
    let recycling = false;
    let closed = false;
    let activeRecycle: Promise<void> = Promise.resolve();
    const recycleIdleReaders = async (): Promise<void> => {
      if (recycling || closed) {
        return;
      }
      recycling = true;
      try {
        for (let i = 0; i < poolSize; i++) {
          if (inFlight[i] !== 0) {
            continue;
          }
          let fresh: PrismaClient;
          try {
            fresh = await openPrismaConnection(config, "reader", observers);
          } catch {
            continue;
          }
          if (closed) {
            fresh.$disconnect().catch(() => undefined);
            continue;
          }
          if (inFlight[i] === 0) {
            const old = readerRaws[i];
            readerRaws[i] = fresh;
            readers[i] = asReadClient(fresh);
            old.$disconnect().catch(() => undefined);
            options?.onReaderRecycle?.(i);
          } else {
            fresh.$disconnect().catch(() => undefined);
          }
        }
      } finally {
        recycling = false;
      }
    };
    const recycleTimer = setInterval(() => {
      activeRecycle = recycleIdleReaders().catch(() => undefined);
    }, recycleIntervalMs);
    recycleTimer.unref?.();

    const now = options?.now ?? (() => performance.now());
    let lastWalTruncateAt = 0;
    let writesSinceCheckpoint = 0;
    let walTruncateTail: Promise<unknown> = Promise.resolve();
    let walMaintenanceTail: Promise<unknown> = Promise.resolve();
    const walPath = walSidecarPath(config.url);
    const walDepthMeasurable =
      walPath !== null || Boolean(options?.probeWalFrames);
    let walProbeAttempts = 0;
    let walProbeAnomalies = 0;
    let lastWalProbeAnomalyReason: WalProbeAnomalyReason | null = null;
    let walProbeAttemptsReported = 0;
    let walProbeAnomaliesReported = 0;
    const recordWalProbeAnomaly = (reason: WalProbeAnomalyReason): void => {
      walProbeAnomalies += 1;
      lastWalProbeAnomalyReason = reason;
    };
    let pageSizeBytes: number | null = null;
    const readPageSizeBytes = async (): Promise<number> => {
      if (pageSizeBytes !== null) {
        return pageSizeBytes;
      }
      let resolved: number | null = null;
      try {
        const rows =
          await writerRaw.$queryRawUnsafe<unknown[]>(SQLITE_PAGE_SIZE_SQL);
        resolved = readPragmaNumber(rows, "page_size");
      } catch {
        resolved = null;
      }
      pageSizeBytes =
        resolved === null || resolved <= 0
          ? SQLITE_DEFAULT_PAGE_SIZE_BYTES
          : resolved;
      return pageSizeBytes;
    };
    const fireWalTruncate = (): void => {
      lastWalTruncateAt = now();
      writesSinceCheckpoint = 0;
      options?.onWalTruncate?.();
      walTruncateTail = writerRaw
        .$executeRawUnsafe(WAL_TRUNCATE_CHECKPOINT_SQL)
        .then(
          () => undefined,
          () => undefined
        );
    };
    const probeWalFrames: () => number | null | Promise<number | null> =
      options?.probeWalFrames ??
      (async (): Promise<number | null> => {
        if (walPath === null) {
          return null;
        }
        let sizeBytes: number;
        try {
          sizeBytes = (await stat(walPath)).size;
        } catch (error) {
          return isMissingFileError(error) ? 0 : null;
        }
        return walFramesFromFileBytes(sizeBytes, await readPageSizeBytes());
      });
    const walSizeVerdict = async (): Promise<WalSizeVerdict> => {
      if (!walDepthMeasurable) {
        return WalSizeVerdict.Unknown;
      }
      walProbeAttempts += 1;
      try {
        const raw = await probeWalFrames();
        const frames = raw === null ? null : toWalFrameCount(raw);
        if (frames === null) {
          recordWalProbeAnomaly(WalProbeAnomalyReason.MalformedRow);
          return WalSizeVerdict.Unknown;
        }
        return frames > WAL_TRUNCATE_FRAME_CEILING
          ? WalSizeVerdict.Over
          : WalSizeVerdict.Under;
      } catch {
        recordWalProbeAnomaly(WalProbeAnomalyReason.ProbeThrew);
        return WalSizeVerdict.Unknown;
      }
    };
    const runWalMaintenance = async (): Promise<void> => {
      if (closed) {
        return;
      }
      writesSinceCheckpoint += 1;
      const at = now();
      if (at < lastWalTruncateAt) {
        lastWalTruncateAt = at - WAL_TRUNCATE_INTERVAL_MS;
      }
      if (at - lastWalTruncateAt < WAL_TRUNCATE_INTERVAL_MS) {
        return;
      }
      if (writesSinceCheckpoint >= WAL_TRUNCATE_WRITE_COUNT) {
        fireWalTruncate();
        return;
      }
      const verdict = await walSizeVerdict();
      if (closed || verdict === WalSizeVerdict.Under) {
        return;
      }
      fireWalTruncate();
    };
    const maybeTruncateWal = async (): Promise<void> => {
      try {
        await runWalMaintenance();
      } finally {
        options?.onWalMaintenanceSettled?.();
      }
    };

    const storageExhaustion = createStorageExhaustionTally();

    let writerInFlight = 0;
    let lastStoreActivityAt = now();
    let shrunkSinceActivity = false;
    let shrinkTail: Promise<unknown> = Promise.resolve();
    const markStoreActivity = (): void => {
      lastStoreActivityAt = now();
      shrunkSinceActivity = false;
    };
    const shrinkConnection = async (client: PrismaClient): Promise<number> => {
      try {
        await client.$executeRawUnsafe(SQLITE_SHRINK_MEMORY_SQL);
        return 1;
      } catch {
        return 0;
      }
    };
    const runOneShrinkPass = async (): Promise<void> => {
      let shrunk = 0;
      if (!closed && writerInFlight === 0) {
        shrunk += await shrinkConnection(writerRaw);
      }
      for (let slot = 0; slot < readerRaws.length; slot++) {
        if (closed || inFlight[slot] !== 0) {
          continue;
        }
        const reader = readerRaws[slot];
        inFlight[slot] += 1;
        try {
          shrunk += await shrinkConnection(reader);
        } finally {
          inFlight[slot] -= 1;
        }
      }
      options?.onShrinkMemory?.(shrunk);
    };
    let activeShrinkPass: Promise<void> | null = null;
    const runShrinkPass = (): Promise<void> => {
      activeShrinkPass ??= runOneShrinkPass().finally(() => {
        activeShrinkPass = null;
      });
      return activeShrinkPass;
    };
    const trackWriterActivity = <T>(run: () => T): T => {
      writerInFlight += 1;
      markStoreActivity();
      let released = false;
      const release = (): void => {
        if (released) {
          return;
        }
        released = true;
        writerInFlight -= 1;
        markStoreActivity();
      };
      try {
        const result = run();
        if (isThenable(result)) {
          result.then(release, release);
          return result;
        }
        release();
        return result;
      } catch (error) {
        release();
        throw error;
      }
    };
    const idleShrinkIntervalMs =
      options?.idleShrinkIntervalMs ?? IDLE_SHRINK_MEMORY_INTERVAL_MS;
    const shrinkTimer = setInterval(() => {
      if (closed || shrunkSinceActivity) {
        return;
      }
      const at = now();
      if (at < lastStoreActivityAt) {
        lastStoreActivityAt = at;
        return;
      }
      if (at - lastStoreActivityAt < idleShrinkIntervalMs) {
        return;
      }
      shrunkSinceActivity = true;
      shrinkTail = runShrinkPass().catch(() => undefined);
    }, idleShrinkIntervalMs);
    shrinkTimer.unref?.();

    return {
      client: wrapWriterActivity(writer, trackWriterActivity),
      readWalProbeHealth: () => {
        const probes = walProbeAttempts - walProbeAttemptsReported;
        const anomalies = walProbeAnomalies - walProbeAnomaliesReported;
        walProbeAttemptsReported = walProbeAttempts;
        walProbeAnomaliesReported = walProbeAnomalies;
        return {
          measurable: walDepthMeasurable,
          probes,
          anomalies,
          lastAnomalyReason: anomalies > 0 ? lastWalProbeAnomalyReason : null,
        };
      },
      readStorageExhaustionHealth: () => storageExhaustion.read(),
      write: (fn, token, opts) => {
        writerInFlight += 1;
        markStoreActivity();
        const result = queue.run(() => fn(writer), token, opts);
        walMaintenanceTail = result.then(
          () => {
            storageExhaustion.recordSuccess();
            writerInFlight -= 1;
            markStoreActivity();
            return maybeTruncateWal();
          },
          (error: unknown) => {
            storageExhaustion.record(error);
            writerInFlight -= 1;
            markStoreActivity();
            return maybeTruncateWal();
          }
        );
        return result;
      },
      read: (fn) => {
        const slot = readerCursor % readers.length;
        readerCursor += 1;
        inFlight[slot] += 1;
        const reader = readers[slot];
        markStoreActivity();
        return Promise.resolve()
          .then(() => fn(reader))
          .finally(() => {
            inFlight[slot] -= 1;
            markStoreActivity();
          });
      },
      shrinkMemory: () => {
        const pass = runShrinkPass();
        shrinkTail = pass.catch(() => undefined);
        return pass;
      },
      disconnect: async () => {
        closed = true;
        clearInterval(recycleTimer);
        clearInterval(shrinkTimer);
        await shrinkTail;
        await activeRecycle;
        await walMaintenanceTail;
        await walTruncateTail;
        await writerRaw.$disconnect();
        for (const reader of readerRaws) {
          await reader.$disconnect();
        }
      },
    };
  } catch (error) {
    await Promise.all(
      opened.map((client) => client.$disconnect().catch(() => undefined))
    );
    throw error;
  }
}

const LIBSQL_FILE_URL_PREFIX = "file:";
const LIBSQL_MEMORY_URL_PATH = ":memory:";
export const WAL_SIDECAR_SUFFIX = "-wal";
const MISSING_FILE_ERROR_CODE = "ENOENT";

export const WalSizeVerdict = {
  Over: "over",
  Under: "under",
  Unknown: "unknown",
} as const;
export type WalSizeVerdict =
  (typeof WalSizeVerdict)[keyof typeof WalSizeVerdict];

export function walSidecarPath(url: string): string | null {
  if (!url.startsWith(LIBSQL_FILE_URL_PREFIX)) {
    return null;
  }
  const withoutQuery = url.split("?")[0];
  const filePath = withoutQuery.slice(LIBSQL_FILE_URL_PREFIX.length);
  if (filePath.length > 0 && filePath !== LIBSQL_MEMORY_URL_PATH) {
    return `${filePath}${WAL_SIDECAR_SUFFIX}`;
  }
  return null;
}

export function walFramesFromFileBytes(
  sizeBytes: number,
  pageSizeBytes: number
): number | null {
  if (!(Number.isFinite(sizeBytes) && Number.isFinite(pageSizeBytes))) {
    return null;
  }
  if (sizeBytes < 0 || pageSizeBytes <= 0) {
    return null;
  }
  if (sizeBytes <= WAL_FILE_HEADER_BYTES) {
    return 0;
  }
  const frameBytes = WAL_FRAME_HEADER_BYTES + pageSizeBytes;
  return Math.floor((sizeBytes - WAL_FILE_HEADER_BYTES) / frameBytes);
}

export function readPragmaNumber(rows: unknown[], key: string): number | null {
  const row = rows[0];
  if (Array.isArray(row)) {
    return toWalFrameCount(row[0]);
  }
  if (row !== null && typeof row === "object") {
    return toWalFrameCount((row as Record<string, unknown>)[key]);
  }
  return null;
}

export function isMissingFileError(error: unknown): boolean {
  return (
    error !== null &&
    typeof error === "object" &&
    "code" in error &&
    (error as { code?: unknown }).code === MISSING_FILE_ERROR_CODE
  );
}

function toWalFrameCount(value: unknown): number | null {
  const frames = Number(value);
  if (!Number.isFinite(frames) || frames < 0) {
    return null;
  }
  return frames;
}

export type WalProbeHealth = {
  measurable: boolean;
  probes: number;
  anomalies: number;
  lastAnomalyReason: WalProbeAnomalyReason | null;
};
