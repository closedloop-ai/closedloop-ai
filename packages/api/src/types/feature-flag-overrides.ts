import { z } from "zod";
import { ONBOARDING_SYNC_IMPROVEMENTS_FLAG_KEY } from "./onboarding-sync-improvements-flag";
import { WEB_GUIDED_ONBOARDING_REQUIRED_PHASES_FLAG_KEY } from "./web-guided-onboarding-required-phases-flag";

export const FEATURE_FLAG_OVERRIDES_STORAGE_KEY =
  "closedloop:feature-flag-overrides" as const;

export const FEATURE_FLAG_OVERRIDES_HEADER =
  "X-Closedloop-Feature-Flag-Overrides" as const;

export const FEATURE_FLAGS_CHECKED_HEADER =
  "X-Closedloop-Feature-Flags-Checked" as const;

/**
 * ISS-12048: flags whose ENABLED state imposes a constraint (declared with
 * `defineRestrictionFlag` in `apps/api/lib/feature-flags/server-feature-flags.ts`:
 * required onboarding phases, onboarding sync improvements). Overriding one could only weaken the system, so
 * every override path refuses them: the browser, the API and the Desktop main
 * process.
 *
 * Kept equal to the API registry's restriction entries by
 * `apps/api/lib/feature-flags/__tests__/feature-flag-request-scope.test.ts`,
 * which fails when a restriction is added there and not here.
 */
export const RESTRICTION_FEATURE_FLAG_KEYS: ReadonlySet<string> = new Set([
  WEB_GUIDED_ONBOARDING_REQUIRED_PHASES_FLAG_KEY,
  ONBOARDING_SYNC_IMPROVEMENTS_FLAG_KEY,
]);

export function isOverridableFeatureFlagKey(key: string): boolean {
  return !RESTRICTION_FEATURE_FLAG_KEYS.has(key);
}

export const FEATURE_FLAG_OVERRIDES_MAX_ENTRIES = 500;
const FEATURE_FLAG_OVERRIDE_KEY_MAX_LENGTH = 200;

const featureFlagOverridesSchema = z.record(
  z.string().min(1).max(FEATURE_FLAG_OVERRIDE_KEY_MAX_LENGTH),
  z.boolean()
);

export function parseFeatureFlagOverrides(
  value: unknown
): Readonly<Record<string, boolean>> {
  const parsed = featureFlagOverridesSchema.safeParse(value);
  const overrides: Record<string, boolean> = Object.create(null);
  if (!parsed.success) {
    return overrides;
  }
  const entries = Object.entries(parsed.data);
  if (entries.length > FEATURE_FLAG_OVERRIDES_MAX_ENTRIES) {
    return overrides;
  }
  for (const [key, enabled] of entries) {
    if (isOverridableFeatureFlagKey(key)) {
      overrides[key] = enabled;
    }
  }
  return overrides;
}
