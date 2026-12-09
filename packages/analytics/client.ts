"use client";

import {
  useFeatureFlag as useFeatureFlagOriginal,
  usePostHog as usePostHogOriginal,
} from "@posthog/next";
import type { FeatureFlagResult } from "posthog-js";
import type { PostHog } from "posthog-js/react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { suppressesFeatureFlag, useCustomerViewState } from "./customer-view";
import {
  featureFlagValueRecordSchema,
  useFeatureFlagOverride,
} from "./feature-flag-overrides";
import { FEATURE_FLAGS_FAIL_OPEN_STORAGE_KEY } from "./feature-flag-storage-contract.mts";
import { isPostHogFlagValueEnabled } from "./feature-flag-value";
import { keys } from "./keys";
import { usePinnedFeatureFlag } from "./pinned-feature-flags";

export type AnalyticsClient = Pick<
  PostHog,
  | "identify"
  | "capture"
  | "reset"
  | "startSessionRecording"
  | "stopSessionRecording"
  | "set_config"
  | "setPersonProperties"
>;
type RawFeatureFlagResult = FeatureFlagResult | boolean | string | undefined;

export function useAnalytics(): AnalyticsClient {
  return usePostHogSafe();
}

export function useFeatureFlag(flag: string): FeatureFlagResult | undefined {
  const customerView = useCustomerViewState();
  const override = useFeatureFlagOverride(flag);
  const pinned = usePinnedFeatureFlag(flag);
  const result = normalizeFeatureFlagResult(flag, useFeatureFlagSafe(flag));
  if (suppressesFeatureFlag(customerView, flag)) {
    return settledFeatureFlagResult(flag, false);
  }
  if (override !== undefined) {
    return settledFeatureFlagResult(flag, override);
  }
  if (pinned !== undefined) {
    return settledFeatureFlagResult(flag, pinned);
  }
  if (result === undefined) {
    return posthogEnabled ? resolveTestingFeatureFlag(flag) : undefined;
  }
  return result;
}

export function useFeatureFlagProductionValue(
  flag: string
): boolean | undefined {
  const pinned = usePinnedFeatureFlag(flag);
  const live = normalizeFeatureFlagResult(flag, useSilentFeatureFlagSafe(flag));
  return pinned ?? live?.enabled;
}

const { NEXT_PUBLIC_POSTHOG_KEY } = keys();
const posthogEnabled = !!NEXT_PUBLIC_POSTHOG_KEY;
const usePostHogSafe = posthogEnabled ? usePostHogOriginal : () => noopClient;
const useFeatureFlagSafe = posthogEnabled
  ? (flag: string) => useFeatureFlagOriginal(flag) as RawFeatureFlagResult
  : useFallbackFeatureFlag;
const useSilentFeatureFlagSafe = posthogEnabled
  ? useSilentPostHogFeatureFlag
  : useFallbackFeatureFlag;

function useSilentPostHogFeatureFlag(flag: string): RawFeatureFlagResult {
  const client = usePostHogOriginal();
  const [result, setResult] = useState(() =>
    readSilentPostHogFeatureFlag(client, flag)
  );
  useEffect(() => {
    setResult(readSilentPostHogFeatureFlag(client, flag));
    return client?.onFeatureFlags(() => {
      setResult(readSilentPostHogFeatureFlag(client, flag));
    });
  }, [client, flag]);
  return result;
}

function readSilentPostHogFeatureFlag(
  client: PostHog | undefined,
  flag: string
): RawFeatureFlagResult {
  const result = client?.getFeatureFlagResult(flag, { send_event: false });
  if (result === undefined && client?.featureFlags?.hasLoadedFlags) {
    return false;
  }
  return result;
}

function normalizeFeatureFlagResult(
  flag: string,
  result: RawFeatureFlagResult
): FeatureFlagResult | undefined {
  if (typeof result === "boolean") {
    return settledFeatureFlagResult(flag, result);
  }
  if (typeof result === "string") {
    return {
      key: flag,
      enabled: isPostHogFlagValueEnabled(result),
      variant: result,
      payload: undefined,
    };
  }
  return result;
}

const noopClient: AnalyticsClient = {
  identify: () => {},
  capture: () => undefined,
  reset: () => {},
  startSessionRecording: () => {},
  stopSessionRecording: () => {},
  set_config: () => {},
  setPersonProperties: () => {},
};

function useFallbackFeatureFlag(flag: string): FeatureFlagResult | undefined {
  const hydrated = useSyncExternalStore(
    subscribeToNothing,
    isClientSnapshot,
    isServerSnapshot
  );
  if (!hydrated) {
    return undefined;
  }
  return (
    resolveTestingFeatureFlag(flag) ?? settledFeatureFlagResult(flag, false)
  );
}

function resolveTestingFeatureFlag(
  flag: string
): FeatureFlagResult | undefined {
  const blanketFailOpen = blanketFailOpenEnabled();
  const fixtureFlags = readFallbackFeatureFlagFixture();
  if (!(blanketFailOpen || fixtureFlags)) {
    return undefined;
  }
  return settledFeatureFlagResult(
    flag,
    blanketFailOpen || fixtureFlags?.[flag] === true
  );
}

function readFallbackFeatureFlagFixture(): Record<string, boolean> | undefined {
  if (globalThis.window === undefined) {
    return undefined;
  }

  try {
    const rawFlags = globalThis.localStorage.getItem(
      FALLBACK_FEATURE_FLAGS_STORAGE_KEY
    );
    if (!rawFlags) {
      return undefined;
    }

    const parsedFlags = featureFlagValueRecordSchema.safeParse(
      JSON.parse(rawFlags)
    );
    return parsedFlags.success ? parsedFlags.data : undefined;
  } catch {
    return undefined;
  }
}

function blanketFailOpenEnabled(): boolean {
  if (globalThis.window === undefined) {
    return false;
  }
  try {
    return (
      globalThis.localStorage.getItem(FEATURE_FLAGS_FAIL_OPEN_STORAGE_KEY) ===
      "true"
    );
  } catch {
    return false;
  }
}

export const postHogFeatureFlagsEnabled = posthogEnabled;

export function useFeatureFlagsLoaded(): boolean {
  const posthog = usePostHogOriginal();
  const [loaded, setLoaded] = useState(!posthogEnabled);

  useEffect(() => {
    if (!posthogEnabled) {
      return;
    }
    const unsubscribe = posthog.onFeatureFlags(() => setLoaded(true));
    return unsubscribe;
  }, [posthog]);

  return loaded;
}

export function usePostHogDistinctId(): string | undefined {
  const posthog = usePostHogOriginal();
  const [distinctId, setDistinctId] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (!posthogEnabled) {
      return;
    }
    const unsubscribe = posthog.onFeatureFlags((_flags, _variants, context) => {
      if (context?.errorsLoading === true) {
        return;
      }
      setDistinctId(posthog.get_distinct_id?.());
    });
    return unsubscribe;
  }, [posthog]);

  return distinctId;
}

function settledFeatureFlagResult(
  flag: string,
  enabled: boolean
): FeatureFlagResult {
  return { key: flag, enabled, variant: undefined, payload: undefined };
}

const FALLBACK_FEATURE_FLAGS_STORAGE_KEY = "closedloop:e2e-feature-flags";

export function useFeatureFlagFreshValue(flag: string): boolean | undefined {
  const client = usePostHogOriginal();
  const [enabled, setEnabled] = useState<boolean | undefined>(undefined);

  useEffect(() => {
    if (!(posthogEnabled && client)) {
      return;
    }
    const read = () => {
      setEnabled(client.getFeatureFlagResult(flag, { fresh: true })?.enabled);
    };
    read();
    return client.onFeatureFlags(read);
  }, [client, flag]);

  return enabled;
}

function subscribeToNothing(): () => void {
  return () => undefined;
}

function isClientSnapshot(): boolean {
  return true;
}

function isServerSnapshot(): boolean {
  return false;
}
