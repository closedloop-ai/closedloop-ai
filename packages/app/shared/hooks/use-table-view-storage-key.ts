"use client";

import { useMemo } from "react";
import { useOptionalAuthSnapshot } from "../auth/use-auth-snapshot";
import { useFeatureFlagGateOptional } from "../feature-flags/use-feature-flag-enabled";
import { ORG_SCOPED_TABLE_VIEW_STATE_FEATURE_FLAG_KEY } from "../lib/feature-flags";
import {
  orgScopedViewStateKey,
  userScopedViewStateKey,
} from "../lib/org-scoped-view-state-key";
import { useResolvedOrDeadline } from "./use-resolved-or-deadline";

export const VIEW_RESTORE_AUTH_DEADLINE_MS = 3000;

export type TableViewStorageKeys = {
  storageKey: string | null;
  restoreStorageKey: string | null;
  fallbackStorageKeys: readonly string[];
  authSettled: boolean;
};

export function useTableViewStorageKey(options: {
  persistKey?: string;
  keyPrefix: string;
}): TableViewStorageKeys {
  const { persistKey, keyPrefix } = options;

  const { userId, orgId, isLoaded: authLoaded } = useOptionalAuthSnapshot();
  const orgScopedGate = useFeatureFlagGateOptional(
    ORG_SCOPED_TABLE_VIEW_STATE_FEATURE_FLAG_KEY,
    VIEW_RESTORE_AUTH_DEADLINE_MS
  );
  const baseStorageKey = useMemo(() => {
    return persistKey ? `${keyPrefix}${persistKey}` : null;
  }, [persistKey, keyPrefix]);
  const orgScopedStorageKey = useMemo(() => {
    if (!baseStorageKey) {
      return null;
    }
    return orgScopedViewStateKey(baseStorageKey, userId, orgId);
  }, [baseStorageKey, userId, orgId]);

  const hasSignedInIdentity = hasStorageIdentity(userId);
  const bareFallbackStorageKeys = useMemo(
    (): readonly string[] =>
      baseStorageKey ? [baseStorageKey] : NO_FALLBACK_STORAGE_KEYS,
    [baseStorageKey]
  );

  const authSettled = useResolvedOrDeadline(
    !baseStorageKey ||
      (authLoaded &&
        orgScopedGate.isReady &&
        (!(orgScopedGate.enabled && hasSignedInIdentity) ||
          orgScopedStorageKey !== null)),
    VIEW_RESTORE_AUTH_DEADLINE_MS
  );

  const keys = useMemo((): Omit<TableViewStorageKeys, "authSettled"> => {
    if (!(baseStorageKey && authSettled)) {
      return NO_STORAGE_KEYS;
    }
    if (!authLoaded) {
      return {
        fallbackStorageKeys: NO_FALLBACK_STORAGE_KEYS,
        restoreStorageKey: baseStorageKey,
        storageKey: null,
      };
    }
    if (!hasSignedInIdentity) {
      return {
        fallbackStorageKeys: NO_FALLBACK_STORAGE_KEYS,
        restoreStorageKey: baseStorageKey,
        storageKey: baseStorageKey,
      };
    }
    if (orgScopedGate.enabled && orgScopedGate.isResolved) {
      return orgScopedStorageKey
        ? {
            fallbackStorageKeys: NO_FALLBACK_STORAGE_KEYS,
            restoreStorageKey: orgScopedStorageKey,
            storageKey: orgScopedStorageKey,
          }
        : NO_STORAGE_KEYS;
    }
    const userStorageKey = userScopedViewStateKey(baseStorageKey, userId);
    return {
      fallbackStorageKeys: bareFallbackStorageKeys,
      restoreStorageKey: userStorageKey,
      storageKey: userStorageKey,
    };
  }, [
    authLoaded,
    authSettled,
    bareFallbackStorageKeys,
    baseStorageKey,
    hasSignedInIdentity,
    orgScopedGate.enabled,
    orgScopedGate.isResolved,
    orgScopedStorageKey,
    userId,
  ]);

  return { authSettled, ...keys };
}

const NO_FALLBACK_STORAGE_KEYS: readonly string[] = [];

const NO_STORAGE_KEYS: Omit<TableViewStorageKeys, "authSettled"> = {
  fallbackStorageKeys: NO_FALLBACK_STORAGE_KEYS,
  restoreStorageKey: null,
  storageKey: null,
};

function hasStorageIdentity(value: string | null | undefined): value is string {
  return Boolean(value?.trim());
}
