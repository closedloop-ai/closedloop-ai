import { readableOnboardingStateSchema } from "@repo/api/src/types/onboarding-persistence";
import { z } from "zod";
import {
  desktopGuestGuidedOnboardingStorageKey,
  readRawFlag,
  removeRawFlag,
  writeRawFlag,
} from "../dashboard/dashboard-storage-keys";

const guestGuidedOnboardingRecordSchema = z
  .object({
    revision: z.number().int().nonnegative(),
    state: readableOnboardingStateSchema,
  })
  .strict();

export type GuestGuidedOnboardingRecord = z.infer<
  typeof guestGuidedOnboardingRecordSchema
>;

export function readGuestGuidedOnboardingRecord(): GuestGuidedOnboardingRecord | null {
  const raw = readRawFlag(desktopGuestGuidedOnboardingStorageKey);
  if (typeof raw !== "string") {
    return null;
  }
  const parsed = parseRecordJson(raw);
  if (parsed === null) {
    return null;
  }
  const result = guestGuidedOnboardingRecordSchema.safeParse(parsed);
  return result.success ? result.data : null;
}

export function writeGuestGuidedOnboardingRecord(
  record: GuestGuidedOnboardingRecord
): void {
  writeRawFlag(desktopGuestGuidedOnboardingStorageKey, JSON.stringify(record));
}

export function clearGuestGuidedOnboardingRecord(): void {
  removeRawFlag(desktopGuestGuidedOnboardingStorageKey);
}

function parseRecordJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}
