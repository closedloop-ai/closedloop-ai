import { RetiredFeatureFlag } from "@repo/api/src/types/retired-feature-flags";

export const RETIRED_FEATURE_FLAG_ASSIGNMENTS: Readonly<
  Record<string, boolean>
> = Object.fromEntries(
  Object.values(RetiredFeatureFlag).map((key) => [key, true])
);
