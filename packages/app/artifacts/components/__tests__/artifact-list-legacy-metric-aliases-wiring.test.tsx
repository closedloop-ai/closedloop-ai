// @vitest-environment jsdom

import { DocumentType } from "@repo/api/src/types/document";
import { ArtifactCostCardKey } from "@repo/app/artifacts/components/artifact-cost-cards";
import { ArtifactList } from "@repo/app/artifacts/components/artifact-list";
import { ARTIFACT_COST_PER_ARTIFACT_KEY } from "@repo/app/artifacts/components/artifact-list-model";
import { DOCUMENTS_INDEX_STORAGE_KEY } from "@repo/app/documents/components/index/documents-index-keys";
import { ArtifactKind } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import { withPageUrlNavigation } from "@repo/app/shared/test-fixtures/page-url-navigation";
import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const shown = vi.hoisted(() => ({
  metricKeys: undefined as ReadonlySet<string> | undefined,
}));

vi.mock(
  "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-shell-controller",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-shell-controller")
      >();
    return {
      ...actual,
      useGenericArtifactListController: (
        ...args: Parameters<typeof actual.useGenericArtifactListController>
      ) => {
        const controller = actual.useGenericArtifactListController(...args);
        shown.metricKeys = controller.visibleMetricKeys;
        return controller;
      },
    };
  }
);
vi.mock("@repo/app/documents/hooks/use-documents", () => ({
  useBatchUpdateStatus: () => ({ isPending: false, mutateAsync: vi.fn() }),
  useDocuments: () => ({
    data: [],
    isLoading: false,
    isFetching: false,
    isError: false,
    refetch: vi.fn(),
  }),
  useUpdateDocument: () => ({ mutate: vi.fn(), mutateAsync: vi.fn() }),
}));
vi.mock("@repo/app/artifacts/components/artifact-summary", () => ({
  ArtifactSummary: () => null,
}));

// The key a Documents metrics list held before ISS-14621, so a literal.
const RETIRED_TOTAL_KEY = "total-cost";

afterEach(() => {
  globalThis.localStorage.clear();
  globalThis.window.history.replaceState({}, "", "/");
});

describe("ISS-14621: ArtifactList widens a retired total metric key", () => {
  it("shows the total and the per-artifact card for a linked retired total", () => {
    globalThis.window.history.replaceState(
      {},
      "",
      `/documents?metrics=documents,${RETIRED_TOTAL_KEY}`
    );

    render(
      <ArtifactList
        artifactKind={ArtifactKind.Document}
        documents={[createMockDocument({ type: DocumentType.Prd })]}
        editHandlers={{}}
        isError={false}
        isFetching={false}
        isLoading={false}
        refetch={vi.fn()}
        searchParams={{}}
        setScrollContainer={vi.fn()}
        sortPersistenceKey={null}
        storageKey={DOCUMENTS_INDEX_STORAGE_KEY}
      />,
      { wrapper: withPageUrlNavigation(AppCoreStoryProviders) }
    );

    expect([...(shown.metricKeys ?? [])]).toEqual([
      "documents",
      ArtifactCostCardKey.Total,
      ARTIFACT_COST_PER_ARTIFACT_KEY,
    ]);
  });
});
