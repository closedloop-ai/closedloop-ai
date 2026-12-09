// @vitest-environment jsdom

import { ArtifactCostCardKey } from "@repo/app/artifacts/components/artifact-cost-cards";
import {
  ARTIFACT_COST_PER_ARTIFACT_KEY,
  ARTIFACT_LEGACY_METRIC_ALIASES,
  artifactListPersistenceKey,
  artifactMetricDefinitions,
} from "@repo/app/artifacts/components/artifact-list-model";
import { DOCUMENTS_INDEX_STORAGE_KEY } from "@repo/app/documents/components/index/documents-index-keys";
import { ARTIFACT_LIST_DOCUMENTS_VIEW } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-remembered-view";
import { useArtifactListShellState } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-shell-state";
import { ArtifactKind } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { ownRecordKey } from "@repo/app/shared/remembered-view/remembered-view-record-key";
import {
  contractProviders,
  userScopedKey,
} from "@repo/app/shared/remembered-view/testing/contract-providers";
import { PageUrlNavigation } from "@repo/app/shared/test-fixtures/page-url-navigation";
import { MetricPolarity } from "@repo/design-system/components/ui/primitives/metric-polarity";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

/**
 * ISS-14621: a Documents metrics list stored before the per-artifact card
 * holds the retired total key and is a whitelist of visible cards. The retired
 * key widens to the total and the new card, and a list the reader then stores
 * holds the current keys, so hiding the new card sticks.
 */
const IDENTITY = { orgId: "org_a", userId: "user_a" };
const STORAGE_KEY = DOCUMENTS_INDEX_STORAGE_KEY;
// The key a list stored before ISS-14621 holds, so a literal.
const RETIRED_TOTAL_KEY = "total-cost";
const Providers = contractProviders();

beforeEach(() => {
  globalThis.localStorage.clear();
  globalThis.window.history.replaceState({}, "", "/");
});

afterEach(() => {
  globalThis.localStorage.clear();
});

describe("ISS-14621: Documents metrics stored before the per-artifact card", () => {
  it("shows the total and the per-artifact card for a stored retired total", () => {
    storeMetrics(["documents", RETIRED_TOTAL_KEY]);

    const { result } = mountShell();

    expect([...result.current.visibleMetricKeys]).toEqual([
      "documents",
      ArtifactCostCardKey.Total,
      ARTIFACT_COST_PER_ARTIFACT_KEY,
    ]);
  });

  it("keeps the per-artifact card hidden once the reader hides it", () => {
    storeMetrics(["documents", RETIRED_TOTAL_KEY]);
    const first = mountShell();

    act(() => {
      first.result.current.setVisibleMetricKeys(
        (current) =>
          new Set(
            [...current].filter((key) => key !== ARTIFACT_COST_PER_ARTIFACT_KEY)
          )
      );
    });
    first.unmount();
    const { result } = mountShell();

    expect([...result.current.visibleMetricKeys]).toEqual([
      "documents",
      ArtifactCostCardKey.Total,
    ]);
  });
});

function mountShell() {
  return renderHook(
    () =>
      useArtifactListShellState({
        configuredColumns: [],
        dateDimensionPresent: true,
        defaultGroupBy: "none",
        legacyMetricAliases: ARTIFACT_LEGACY_METRIC_ALIASES,
        persistenceKey: artifactListPersistenceKey(STORAGE_KEY),
        rememberedView: {
          declaration: ARTIFACT_LIST_DOCUMENTS_VIEW,
          key: STORAGE_KEY,
        },
        summaryMetricDefinitions: artifactMetricDefinitions(
          ArtifactKind.Document
        ).map((metric) => ({
          ...metric,
          delta: 0,
          deltaPolarity: MetricPolarity.Neutral,
        })),
      }),
    { wrapper: Wrapper }
  );
}

function Wrapper({ children }: { children: ReactNode }) {
  return (
    <Providers identity={IDENTITY}>
      <PageUrlNavigation>{children}</PageUrlNavigation>
    </Providers>
  );
}

function storeMetrics(metrics: readonly string[]) {
  globalThis.localStorage.setItem(
    ownRecordKey(
      userScopedKey(
        `${ARTIFACT_LIST_DOCUMENTS_VIEW.keyPrefix}${STORAGE_KEY}`,
        IDENTITY
      )
    ),
    JSON.stringify({ metrics })
  );
}
