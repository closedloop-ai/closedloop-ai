import { RetiredFeatureFlag } from "@repo/api/src/types/retired-feature-flags";

export const AGENT_BREADCRUMB_HONESTY_PARITY = {
  flagKey: RetiredFeatureFlag.AgentsDetailHonesty,
  componentName: "RTK Optimizer",
  hashSlug:
    "skill::c22ccd465ae7be300736a0ed014fbbc9a9721872ab6cf5cab5c1e5f72d5e26dd",
  flagOn: {
    web: "RTK Optimizer",
    desktop: "RTK Optimizer",
  },
  flagOff: {
    web: "Agent",
    desktop: "RTK Optimizer",
  },
} as const;
