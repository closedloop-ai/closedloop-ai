import type { ArtifactLinkEndpoint } from "@repo/api/src/types/artifact";
import {
  type BranchProductEligibility,
  BranchProductEligibility as BranchProductEligibilityValue,
} from "@repo/api/src/types/branch-product-eligibility";
import { getBranchRoute } from "@repo/app/shared/lib/artifact-detail-routes";

export const BranchNavigationDisposition = {
  CanonicalDetails: "canonical_details",
  Compatibility: "compatibility",
  Unavailable: "unavailable",
} as const;
export type BranchNavigationDisposition =
  (typeof BranchNavigationDisposition)[keyof typeof BranchNavigationDisposition];

export type BranchDetailsNavigation =
  | {
      disposition: typeof BranchNavigationDisposition.CanonicalDetails;
      href: string;
    }
  | {
      disposition: typeof BranchNavigationDisposition.Compatibility;
      href: string;
    }
  | {
      disposition: typeof BranchNavigationDisposition.Unavailable;
      href: null;
    };

export function resolveBranchDetailsNavigation(input: {
  branchArtifactId: string;
  hasCompatibilityProviderFallback?: boolean;
  productEligibility?: BranchProductEligibility;
  rolloutEnabled: boolean;
}): BranchDetailsNavigation {
  if (input.productEligibility !== BranchProductEligibilityValue.Eligible) {
    return {
      disposition: BranchNavigationDisposition.Unavailable,
      href: null,
    };
  }
  if (!input.rolloutEnabled) {
    if (input.hasCompatibilityProviderFallback !== true) {
      return {
        disposition: BranchNavigationDisposition.Unavailable,
        href: null,
      };
    }
    return {
      disposition: BranchNavigationDisposition.Compatibility,
      href: `/build/${encodeURIComponent(input.branchArtifactId)}`,
    };
  }
  return {
    disposition: BranchNavigationDisposition.CanonicalDetails,
    href: getBranchRoute(input.branchArtifactId),
  };
}

export function canonicalBranchRoute(
  endpoint: Pick<
    ArtifactLinkEndpoint,
    "id" | "hasCompatibilityProviderFallback" | "productEligibility"
  >
): string | null {
  return resolveBranchDetailsNavigation({
    branchArtifactId: endpoint.id,
    hasCompatibilityProviderFallback: endpoint.hasCompatibilityProviderFallback,
    productEligibility: endpoint.productEligibility,
    rolloutEnabled: true,
  }).href;
}

export function compatibilityBranchRoute(
  endpoint: Pick<
    ArtifactLinkEndpoint,
    "id" | "hasCompatibilityProviderFallback" | "productEligibility"
  >
): string | null {
  return resolveBranchDetailsNavigation({
    branchArtifactId: endpoint.id,
    hasCompatibilityProviderFallback: endpoint.hasCompatibilityProviderFallback,
    productEligibility: endpoint.productEligibility,
    rolloutEnabled: false,
  }).href;
}
