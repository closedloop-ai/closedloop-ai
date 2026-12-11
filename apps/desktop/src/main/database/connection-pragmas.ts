const BUSY_TIMEOUT_MS = 15_000;

const CACHE_SIZE_KIB = 16_384;

const MMAP_SIZE_BYTES = 134_217_728;

const JOURNAL_SIZE_LIMIT_BYTES = 67_108_864;

export type ConnectionRole = "writer" | "reader";

export function connectionPragmaStatements(role: ConnectionRole): string[] {
  const statements = [
    `PRAGMA busy_timeout=${BUSY_TIMEOUT_MS}`,
    "PRAGMA journal_mode=WAL",
    "PRAGMA foreign_keys=ON",
    "PRAGMA synchronous=NORMAL",
  ];
  if (role === "reader") {
    statements.push("PRAGMA query_only=ON");
  }
  statements.push(
    "PRAGMA wal_autocheckpoint=256",
    `PRAGMA journal_size_limit=${JOURNAL_SIZE_LIMIT_BYTES}`,
    `PRAGMA cache_size=-${CACHE_SIZE_KIB}`,
    `PRAGMA mmap_size=${MMAP_SIZE_BYTES}`
  );
  return statements;
}

export const WAL_TRUNCATE_INTERVAL_MS = 5000;
export const WAL_TRUNCATE_CHECKPOINT_SQL = "PRAGMA wal_checkpoint(TRUNCATE)";

export const WAL_TRUNCATE_WRITE_COUNT = 64;

export const WAL_TRUNCATE_FRAME_CEILING = 16_384;

export const WAL_FILE_HEADER_BYTES = 32;
export const WAL_FRAME_HEADER_BYTES = 24;
export const SQLITE_PAGE_SIZE_SQL = "PRAGMA page_size";
export const SQLITE_DEFAULT_PAGE_SIZE_BYTES = 4096;

export const DEFAULT_READER_POOL_SIZE = 2;

export const SQLITE_SHRINK_MEMORY_SQL = "PRAGMA shrink_memory";

export const IDLE_SHRINK_MEMORY_INTERVAL_MS = 15_000;
