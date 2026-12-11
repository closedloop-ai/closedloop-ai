import { RetiredFeatureFlag } from "./retired-feature-flags.ts";
export type DesktopFeatureFlagAssignment = {
  userId: string;
  resolved: boolean;
  flags: Record<string, boolean>;
  organizationEvaluated?: string[];
};

export const ANONYMOUS_DESKTOP_FEATURE_FLAG_KEYS: readonly string[] = [
  RetiredFeatureFlag.DesktopSessionReplay,
];

export const DESKTOP_ANONYMOUS_FEATURE_FLAGS_PATH =
  "/desktop/feature-flags/anonymous";

export const DESKTOP_FEATURE_FLAGS_NODE_UUID_HEADER = "x-desktop-node-uuid";
