export const ForksOnlyReason = {
  NextRequireHook: "next-require-hook",
  UnforgeableWindow: "unforgeable-window",
  UnforgeableLocation: "unforgeable-location",
  CrossRealmJson: "cross-realm-json",
  ProcessTimeZone: "process-time-zone",
} as const;
export type ForksOnlyReason =
  (typeof ForksOnlyReason)[keyof typeof ForksOnlyReason];

export const FORKS_ONLY_FILES: Record<string, ForksOnlyReason> = {
  "__tests__/lib/api-origin.test.ts": ForksOnlyReason.UnforgeableWindow,
  "__tests__/lib/datadog-rum-client.test.ts": ForksOnlyReason.UnforgeableWindow,
  "__tests__/lib/og-metadata.test.ts": ForksOnlyReason.UnforgeableWindow,
  "__tests__/missing-static-file-404.test.ts": ForksOnlyReason.NextRequireHook,
  "__tests__/proxy-health-bypass.test.ts": ForksOnlyReason.NextRequireHook,
  "__tests__/proxy-middleware-order.test.ts": ForksOnlyReason.NextRequireHook,
  "__tests__/proxy-posthog-ingest.test.ts": ForksOnlyReason.NextRequireHook,
  "__tests__/static-500-page-degrades-without-scripts.test.ts":
    ForksOnlyReason.NextRequireHook,
  "app/(authenticated)/[orgSlug]/branches/[branchId]/__tests__/branch-timeline-canonical-grid-mounted.test.tsx":
    ForksOnlyReason.ProcessTimeZone,
  "app/(authenticated)/[orgSlug]/my-artifacts/lib/__tests__/assigned-tree-facet-params.test.ts":
    ForksOnlyReason.ProcessTimeZone,
  "app/(authenticated)/[orgSlug]/settings/components/__tests__/github-integration-card.test.tsx":
    ForksOnlyReason.UnforgeableLocation,
  "app/(authenticated)/[orgSlug]/settings/components/v2/profile/__tests__/profile-settings-panel-body.test.tsx":
    ForksOnlyReason.UnforgeableLocation,
  "app/(authenticated)/[orgSlug]/settings/components/v2/profile/__tests__/use-sign-in-method-actions.test.ts":
    ForksOnlyReason.UnforgeableLocation,
  "app/(unauthenticated)/accept-invitation/__tests__/accept-invitation-client.test.tsx":
    ForksOnlyReason.UnforgeableLocation,
  "app/(unauthenticated)/connect/github/__tests__/github-connect-redirect-client.test.tsx":
    ForksOnlyReason.UnforgeableLocation,
  "app/(unauthenticated)/connect/github/link/__tests__/clerk-github-link-client.test.tsx":
    ForksOnlyReason.UnforgeableLocation,
  "app/(unauthenticated)/connect/github/link/__tests__/clerk-github-link-failure-attribution.test.tsx":
    ForksOnlyReason.UnforgeableLocation,
  "app/api/docs-help/__tests__/route.test.ts": ForksOnlyReason.CrossRealmJson,
};
