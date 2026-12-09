import { z } from "zod";
import type { TranscriptByteInventory } from "./transcript-byte-inventory-types.js";
import {
  TranscriptHarnessOutcome,
  TranscriptInventoryCompleteness,
} from "./transcript-byte-inventory-types.js";
import { TranscriptSourceHarness } from "./transcript-sync-types.js";

const inventoryByteCount = z
  .number()
  .refine(Number.isSafeInteger)
  .nonnegative();

const harnessValue = z.enum([
  TranscriptSourceHarness.Claude,
  TranscriptSourceHarness.Codex,
  TranscriptSourceHarness.OpenCode,
]);

const completenessValue = z.enum([
  TranscriptInventoryCompleteness.Complete,
  TranscriptInventoryCompleteness.Partial,
  TranscriptInventoryCompleteness.Unavailable,
]);

const outcomeValue = z.enum([
  TranscriptHarnessOutcome.Measured,
  TranscriptHarnessOutcome.Absent,
  TranscriptHarnessOutcome.Disabled,
  TranscriptHarnessOutcome.Impaired,
]);

const unreadCollection = z.array(z.unknown());
const unreadTally = z.record(z.string(), z.unknown());

const inventorySchema = z.looseObject({
  inventoryRevision: inventoryByteCount,
  parseCompleteness: completenessValue,
  uploadCompleteness: completenessValue,
  evidence: z.array(
    z.looseObject({ harness: harnessValue, outcome: outcomeValue })
  ),
  enumeratedHarnesses: z.array(harnessValue),
  discoveredBytes: inventoryByteCount,
  eligibleParseBytes: inventoryByteCount,
  excludedBytes: inventoryByteCount,
  physicalBytes: inventoryByteCount,
  attributableRawBytes: inventoryByteCount,
  sessionsByHarness: z
    .array(
      z.looseObject({
        harness: harnessValue,
        sessionCount: inventoryByteCount.refine((count) => count > 0),
      })
    )
    .refine(
      (rows) => new Set(rows.map((row) => row.harness)).size === rows.length
    ),
  impairments: unreadCollection,
  eligibleFiles: unreadCollection,
  exclusionsByReason: unreadTally,
  uploadExclusionsByReason: unreadTally,
});

const INVENTORY_GUARD_KEY_WITNESS: Record<
  keyof TranscriptByteInventory,
  z.ZodTypeAny
> = inventorySchema.shape;

export function isTranscriptByteInventory(
  value: unknown
): value is TranscriptByteInventory {
  return inventorySchema.safeParse(value).success;
}

export { INVENTORY_GUARD_KEY_WITNESS };
