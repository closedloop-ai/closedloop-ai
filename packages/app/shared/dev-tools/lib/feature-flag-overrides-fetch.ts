import {
  FEATURE_FLAG_OVERRIDES_HEADER,
  FEATURE_FLAG_OVERRIDES_STORAGE_KEY,
  FEATURE_FLAGS_CHECKED_HEADER,
  parseFeatureFlagOverrides,
} from "@repo/api/src/types/feature-flag-overrides";
import { recordServerCheckedFeatureFlags } from "./checked-feature-flags-store";

export function withFeatureFlagOverrides(doFetch: typeof fetch): typeof fetch {
  return async (input, init) => {
    const page = readCurrentPagePath();
    const headers = new Headers(init?.headers);
    headers.set(FEATURE_FLAG_OVERRIDES_HEADER, readStoredOverridesJson());
    const response = await doFetch(input, { ...init, headers });
    const checked = response.headers.get(FEATURE_FLAGS_CHECKED_HEADER);
    if (checked) {
      recordServerCheckedFeatureFlags(page, checked.split(","));
    }
    return response;
  };
}

function readCurrentPagePath(): string {
  const hash = globalThis.location?.hash;
  if (hash?.startsWith("#/")) {
    return hash.slice(1).split("?")[0] ?? "/";
  }
  return globalThis.location?.pathname ?? "/";
}

function readStoredOverridesJson(): string {
  let raw: string | null = null;
  try {
    raw = globalThis.localStorage?.getItem(FEATURE_FLAG_OVERRIDES_STORAGE_KEY);
  } catch {
    raw = null;
  }
  let stored: unknown = null;
  try {
    stored = raw ? JSON.parse(raw) : null;
  } catch {
    stored = null;
  }
  return JSON.stringify(parseFeatureFlagOverrides(stored));
}
