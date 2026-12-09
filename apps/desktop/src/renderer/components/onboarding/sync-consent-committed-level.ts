import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import type { SyncConsentLevel } from "@repo/app/onboarding/components/sync-consent";

export type RecordSyncConsentResult = {
  level: DataSyncLevel;
  organizationId: string | null;
};

export const SAVE_FAILED_MESSAGE =
  "We couldn't save your choice. Please try again.";

export function committedSyncConsentLevel(
  returned: string | undefined,
  requested: SyncConsentLevel
): SyncConsentLevel {
  if (
    returned === DataSyncLevel.Off ||
    returned === DataSyncLevel.Metadata ||
    returned === DataSyncLevel.Full
  ) {
    return returned;
  }
  return requested;
}
