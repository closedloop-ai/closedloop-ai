import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  type BranchProductEligibility,
  BranchProductEligibility as BranchProductEligibilityValue,
} from "@repo/api/src/types/branch-product-eligibility";
import type { DetailedArtifact } from "@repo/api/src/types/project-tree";
import { genericArtifacts } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { ELIGIBLE_BRANCH_NAVIGATION_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { makeRawArtifact } from "@repo/app/shared/test-fixtures/documents";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { cleanup, render, renderHook, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { ProjectArtifactParents } from "../../components/project-artifact-title";
import type { ProjectArtifactReadModel } from "../../lib/project-artifact-read-model";
import { useProjectArtifactRowHref } from "../use-project-nav-origin";

const BRANCH_ID = "22222222-2222-7222-8222-222222222227";

afterEach(cleanup);

type MatrixCase = {
  eligibility?: BranchProductEligibility;
  fallback?: boolean;
  rolloutEnabled: boolean;
  expected: string | undefined;
};

const MATRIX: readonly MatrixCase[] = [
  {
    eligibility: BranchProductEligibilityValue.Eligible,
    rolloutEnabled: true,
    expected: `/org/branches/${BRANCH_ID}`,
  },
  {
    eligibility: BranchProductEligibilityValue.Eligible,
    fallback: true,
    rolloutEnabled: false,
    expected: `/org/build/${BRANCH_ID}`,
  },
  {
    eligibility: BranchProductEligibilityValue.Eligible,
    rolloutEnabled: false,
    expected: undefined,
  },
  {
    eligibility: BranchProductEligibilityValue.Ineligible,
    rolloutEnabled: true,
    expected: undefined,
  },
  { rolloutEnabled: true, expected: undefined },
];

describe("useProjectArtifactRowHref Branch rows", () => {
  it.each(MATRIX)("follows the fail-closed matrix (%o)", (matrix) => {
    const href = renderRowHref(
      makeRawArtifact(ArtifactType.Branch, {
        id: BRANCH_ID,
        ...(matrix.eligibility && { productEligibility: matrix.eligibility }),
        ...(matrix.fallback && { hasCompatibilityProviderFallback: true }),
      }),
      matrix.rolloutEnabled
    );
    expect(href).toBe(matrix.expected);
  });
});

describe("ProjectArtifactParents Branch parents", () => {
  it.each(MATRIX)("follows the fail-closed matrix (%o)", (matrix) => {
    const parent = makeRawArtifact(ArtifactType.Branch, {
      id: BRANCH_ID,
      name: "Parent branch",
      ...(matrix.eligibility && { productEligibility: matrix.eligibility }),
      ...(matrix.fallback && { hasCompatibilityProviderFallback: true }),
    });
    render(<ProjectArtifactParents parents={[parent]} />, {
      wrapper: providers(matrix.rolloutEnabled),
    });
    expect(
      screen.getByText(parent.name).closest("a")?.getAttribute("href") ??
        undefined
    ).toBe(matrix.expected);
  });
});

function providers(rolloutEnabled: boolean) {
  const navigation = createMemoryNavigation({ orgSlug: "org" });
  const adapter = createStaticFeatureFlagAdapter({
    enabledFlags: rolloutEnabled
      ? [ELIGIBLE_BRANCH_NAVIGATION_FEATURE_FLAG_KEY]
      : [],
  });
  return ({ children }: { children: ReactNode }) => (
    <NavigationProvider adapter={navigation.adapter}>
      <FeatureFlagAdapterProvider adapter={adapter}>
        {children}
      </FeatureFlagAdapterProvider>
    </NavigationProvider>
  );
}

function renderRowHref(
  artifact: DetailedArtifact,
  rolloutEnabled: boolean
): string | undefined {
  const model: ProjectArtifactReadModel = {
    artifactsById: new Map([[artifact.id, artifact]]),
    orderedArtifactIds: [artifact.id],
    parentByArtifactId: new Map(),
    parentContextByArtifactId: new Map(),
    hierarchyByArtifactId: new Map(),
    truncation: undefined,
  };
  const wrapper = providers(rolloutEnabled);
  const { result } = renderHook(() => useProjectArtifactRowHref(model), {
    wrapper,
  });
  const [row] = genericArtifacts;
  if (!row) {
    throw new Error("Expected a generic artifact fixture");
  }
  return result.current({ ...row, id: artifact.id });
}
