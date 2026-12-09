export const StorageExhaustionReason = {
  SqliteFull: "sqlite_full",
  Enospc: "enospc",
  Unattributed: "unattributed",
} as const;
export type StorageExhaustionReason =
  (typeof StorageExhaustionReason)[keyof typeof StorageExhaustionReason];

export function isStorageExhaustionReason(
  value: unknown
): value is StorageExhaustionReason {
  return REASON_VALUES.includes(value as StorageExhaustionReason);
}

export const STORAGE_EXHAUSTION_REASON_KEY = "storageExhaustionReason";

export type StorageExhaustionHealth = {
  failures: number;
  lastReason: StorageExhaustionReason | null;
  active: boolean;
};

export type StorageExhaustionTally = {
  record(error: unknown): void;
  recordSuccess(): void;
  read(): StorageExhaustionHealth;
};

export function createStorageExhaustionTally(): StorageExhaustionTally {
  let failures = 0;
  let lastReason: StorageExhaustionReason | null = null;
  let active = false;
  return {
    record(error: unknown): void {
      const reason = storageReasonOf(error);
      if (reason === null) {
        return;
      }
      failures += 1;
      lastReason = reason;
      active = true;
    },
    recordSuccess(): void {
      lastReason = null;
      active = false;
    },
    read(): StorageExhaustionHealth {
      const window = { failures, lastReason, active };
      failures = 0;
      return window;
    },
  };
}

export function classifyStorageExhaustion(
  error: unknown
): StorageExhaustionReason | null {
  const pending: unknown[] = [error];
  for (let visited = 0; visited < MAX_LINKS_VISITED; visited += 1) {
    const link = pending.shift();
    if (link === undefined) {
      break;
    }
    const code = codeReasonOf(link);
    if (code !== null) {
      return code;
    }
    pending.push(...causeLinksOf(link));
  }
  return null;
}

export function storageReasonOf(
  error: unknown
): StorageExhaustionReason | null {
  try {
    return classifyStorageExhaustion(error);
  } catch {
    return null;
  }
}

export function describeStorageExhaustedWrite(
  label: string,
  reason: StorageExhaustionReason
): string {
  return `${label}: dropped because ${REASON_DESCRIPTION[reason]} (${reason}); this write is best-effort and is not replayed`;
}

const REASON_DESCRIPTION: Record<StorageExhaustionReason, string> = {
  [StorageExhaustionReason.SqliteFull]:
    "SQLite reported the database or disk is full",
  [StorageExhaustionReason.Enospc]:
    "the filesystem reported no space left on device",
  [StorageExhaustionReason.Unattributed]:
    "the store reported an out-of-space condition with no attributable code",
};

const MAX_LINKS_VISITED = 12;
const SQLITE_FULL_PRIMARY_CODE = 13;
const SQLITE_PRIMARY_CODE_MODULUS = 256;
const SQLITE_FULL_CODE_NAME = "SQLITE_FULL";
const ENOSPC_CODE_NAME = "ENOSPC";

const REASON_VALUES: readonly StorageExhaustionReason[] = Object.values(
  StorageExhaustionReason
);

function propertyOf(value: unknown, key: string): unknown {
  if (value === null || typeof value !== "object") {
    return undefined;
  }
  return Reflect.get(value, key);
}

function causeLinksOf(value: unknown): unknown[] {
  const links: unknown[] = [];
  const cause = propertyOf(value, "cause");
  if (cause !== undefined && cause !== value) {
    links.push(cause);
  }
  const adapterCause = propertyOf(
    propertyOf(propertyOf(value, "meta"), "driverAdapterError"),
    "cause"
  );
  if (adapterCause !== undefined && adapterCause !== value) {
    links.push(adapterCause);
  }
  return links;
}

function codeReasonOf(value: unknown): StorageExhaustionReason | null {
  const carried = propertyOf(value, STORAGE_EXHAUSTION_REASON_KEY);
  if (isStorageExhaustionReason(carried)) {
    return carried;
  }
  const code = propertyOf(value, "code");
  if (code === SQLITE_FULL_CODE_NAME) {
    return StorageExhaustionReason.SqliteFull;
  }
  if (code === ENOSPC_CODE_NAME) {
    return StorageExhaustionReason.Enospc;
  }
  const numeric = [
    propertyOf(value, "rawCode"),
    propertyOf(value, "extendedCode"),
    propertyOf(value, "errcode"),
  ];
  return numeric.some(isSqliteFullCode)
    ? StorageExhaustionReason.SqliteFull
    : null;
}

export function attachStorageExhaustionReason(
  error: Error,
  reason: StorageExhaustionReason
): void {
  Object.defineProperty(error, STORAGE_EXHAUSTION_REASON_KEY, {
    value: reason,
    writable: true,
    enumerable: false,
    configurable: true,
  });
}

function isSqliteFullCode(value: unknown): boolean {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    Math.abs(value) % SQLITE_PRIMARY_CODE_MODULUS === SQLITE_FULL_PRIMARY_CODE
  );
}
