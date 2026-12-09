import { z } from "zod";
import {
  COMPONENT_MAX_DEAD_LETTERED_IDS,
  type ComponentSyncDeadLetterTracker,
} from "./agent-component-sync-dead-letter.js";

export type ComponentDeadLetterRecord = {
  id: string;
  attempts: number;
  tombstoned: boolean;
  retryAfterEpochMs?: number;
};

export const componentDeadLetterRecordSchema = z.object({
  id: z.string().min(1),
  attempts: z.int().nonnegative(),
  tombstoned: z.boolean(),
  retryAfterEpochMs: z.int().nonnegative().optional(),
});

export type ComponentDeadLetterReadResult = {
  records: ComponentDeadLetterRecord[];
  droppedCount: number;
};

export function parseComponentDeadLetterRecords(
  value: unknown
): ComponentDeadLetterReadResult {
  if (!Array.isArray(value)) {
    return { records: [], droppedCount: 0 };
  }
  const records: ComponentDeadLetterRecord[] = [];
  for (const entry of value.slice(0, COMPONENT_MAX_DEAD_LETTERED_IDS)) {
    const parsed = componentDeadLetterRecordSchema.safeParse(entry);
    if (parsed.success) {
      records.push(parsed.data);
    }
  }
  return { records, droppedCount: value.length - records.length };
}

export function componentDeadLetterRecordsWereDropped(
  reported: number | undefined
): boolean {
  if (reported === undefined) {
    return false;
  }
  if (!Number.isSafeInteger(reported) || reported < 0) {
    return true;
  }
  return reported > 0;
}

export type PersistedComponentDeadLetterSnapshot = {
  deadLetteredIds?: readonly string[];
  deadLetterAttempts?: unknown;
  deadLetterAttemptsDropped?: number;
};

export function seedTrackerFromPersistedDeadLetters(input: {
  tracker: Pick<ComponentSyncDeadLetterTracker, "seedDeadLetters">;
  snapshot: PersistedComponentDeadLetterSnapshot;
  nowMs: number;
  onRecordsDropped: (message: string) => void;
}): void {
  const ids = input.snapshot.deadLetteredIds;
  if (!ids?.length) {
    return;
  }
  const { records, droppedCount } = parseComponentDeadLetterRecords(
    input.snapshot.deadLetterAttempts
  );
  const recordsWereDropped =
    componentDeadLetterRecordsWereDropped(
      input.snapshot.deadLetterAttemptsDropped
    ) || droppedCount > 0;
  if (recordsWereDropped) {
    input.onRecordsDropped(
      `durable dead-letter bookkeeping was unreadable for ${ids.length} tracked id(s) (store refused ${input.snapshot.deadLetterAttemptsDropped ?? 0}, this read refused ${droppedCount}); seeding every unmatched id as tombstoned so the cap cannot evict a row nothing else can re-drive`
    );
  }
  input.tracker.seedDeadLetters(ids, input.nowMs, records, recordsWereDropped);
}
