import type { BranchAnalyticsRollupOrganizationRow } from "@/app/branches/branch-analytics-rollup-contract";

export function dueRollupOrganizationRow(
  organizationId: string,
  asOf: Date
): BranchAnalyticsRollupOrganizationRow {
  return { organizationId, asOf, hasRollupState: true };
}

export function neverRolledUpOrganizationRow(
  organizationId: string
): BranchAnalyticsRollupOrganizationRow {
  return { organizationId, asOf: null, hasRollupState: false };
}

export function unstampedRollupOrganizationRow(
  organizationId: string
): BranchAnalyticsRollupOrganizationRow {
  return { organizationId, asOf: null, hasRollupState: true };
}
