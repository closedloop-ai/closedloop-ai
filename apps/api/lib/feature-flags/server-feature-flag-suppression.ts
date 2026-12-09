import type { ServerFeatureFlag } from "./server-feature-flag";
import type { RegisteredGrantFeatureFlag } from "./server-feature-flags";

const GRANT_SUPPRESSION_BRAND: unique symbol = Symbol("grantSuppression");

export type GrantSuppression = {
  readonly suppressedKeys: ReadonlySet<string>;
  readonly [GRANT_SUPPRESSION_BRAND]: true;
};

export function suppressGrants(
  flags: readonly RegisteredGrantFeatureFlag[]
): GrantSuppression {
  return {
    suppressedKeys: new Set(flags.map((flag) => flag.key)),
    [GRANT_SUPPRESSION_BRAND]: true,
  };
}

export function isFlagSuppressed(
  suppression: GrantSuppression | undefined,
  flag: ServerFeatureFlag
): boolean {
  return suppression?.suppressedKeys.has(flag.key) === true;
}
