import type { SyncConsentLevel } from "@repo/app/onboarding/components/sync-consent";
import { useCallback, useState } from "react";
import {
  committedSyncConsentLevel,
  SAVE_FAILED_MESSAGE,
} from "../components/onboarding/sync-consent-committed-level";
import {
  type CommittedSyncConsentReply,
  committedSyncConsentReply,
} from "../components/onboarding/sync-consent-reply";

export type CommittedSyncConsent = {
  level: SyncConsentLevel;
  organizationId: string | null;
};

export type OnboardingSyncPersistence = {
  error: string | null;
  persist: (level: SyncConsentLevel) => Promise<CommittedSyncConsent | null>;
  saving: boolean;
};

export function useOnboardingSyncPersistence(
  organizationId: string | null
): OnboardingSyncPersistence {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const persist = useCallback(
    async (level: SyncConsentLevel): Promise<CommittedSyncConsent | null> => {
      setSaving(true);
      setError(null);
      const committed = await recordSyncConsent(level, organizationId);
      setSaving(false);
      if (committed === null) {
        setError(SAVE_FAILED_MESSAGE);
        return null;
      }
      return {
        level: committedSyncConsentLevel(committed.level, level),
        organizationId: committed.organizationId,
      };
    },
    [organizationId]
  );

  return { error, persist, saving };
}

async function recordSyncConsent(
  level: SyncConsentLevel,
  organizationId: string | null
): Promise<CommittedSyncConsentReply | null> {
  const record = window.desktopApi?.recordSyncConsent;
  if (!record) {
    return null;
  }
  try {
    return committedSyncConsentReply(await record({ level, organizationId }));
  } catch {
    return null;
  }
}
