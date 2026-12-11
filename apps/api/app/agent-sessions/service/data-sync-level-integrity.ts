import {
  type DataSyncLevel,
  toDataSyncLevel,
} from "@repo/api/src/types/data-sync-level";
import { log } from "@repo/observability/log";
import { FixedWindowRateLimiter } from "@/lib/fixed-window-rate-limiter";

export const SESSION_DATA_SYNC_LEVEL_CORRUPT_EVENT =
  "agent_session_data_sync_level_corrupt";

export const DATA_SYNC_LEVEL_CORRUPT_WINDOW_MS = 60_000;

export const DATA_SYNC_LEVEL_CORRUPT_MAX_ENTRIES = 10_000;

export const CORRUPT_DATA_SYNC_LEVEL_SAMPLE_MAX_LENGTH = 64;

export type DataSyncLevelIntegrityContext = {
  organizationId: string;
  sessionId: string;
};

export function readPersistedDataSyncLevel(
  stored: unknown,
  context: DataSyncLevelIntegrityContext
): DataSyncLevel | undefined {
  const level = toDataSyncLevel(stored);
  if (level === undefined && stored != null) {
    reportCorruptDataSyncLevel(stored, context);
  }
  return level;
}

export function resetDataSyncLevelCorruptBudget(): void {
  emissionBudget.clear();
}

function reportCorruptDataSyncLevel(
  stored: NonNullable<unknown>,
  context: DataSyncLevelIntegrityContext
): void {
  if (!emissionBudget.attempt(context.organizationId, Date.now())) {
    return;
  }
  const rendered = String(stored);
  log.warn(SESSION_DATA_SYNC_LEVEL_CORRUPT_EVENT, {
    organizationId: context.organizationId,
    sessionId: context.sessionId,
    storedValueSample: rendered.slice(
      0,
      CORRUPT_DATA_SYNC_LEVEL_SAMPLE_MAX_LENGTH
    ),
    storedValueLength: rendered.length,
  });
}

const emissionBudget = new FixedWindowRateLimiter({
  maxEntries: DATA_SYNC_LEVEL_CORRUPT_MAX_ENTRIES,
  maxRequests: 1,
  windowMs: DATA_SYNC_LEVEL_CORRUPT_WINDOW_MS,
});
