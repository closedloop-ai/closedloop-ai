// @vitest-environment jsdom

import { DocumentType } from "@repo/api/src/types/document";
import { ArtifactList } from "@repo/app/artifacts/components/artifact-list";
import type { ArtifactListRememberedViewOptions } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-remembered-view";
import type { ArtifactListFilters } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-route-state";
import { ArtifactKind } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { rosterCoverage } from "@repo/app/shared/remembered-view/facet-list-field";
import { RememberedUniverseStatus } from "@repo/app/shared/remembered-view/remembered-view-field";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import { withPageUrlNavigation } from "@repo/app/shared/test-fixtures/page-url-navigation";
import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const rosters = vi.hoisted(() => ({
  read: undefined as ArtifactListRememberedViewOptions["universes"],
  bound: undefined as ArtifactListRememberedViewOptions["universes"],
}));

vi.mock("@repo/app/artifacts/hooks/use-artifact-list-roster-universes", () => ({
  useArtifactListRosterUniverses: () => rosters.read,
}));
vi.mock(
  "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-remembered-view",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-remembered-view")
      >();
    return {
      ...actual,
      useArtifactListRememberedView: (
        options: Parameters<typeof actual.useArtifactListRememberedView>[0]
      ) => {
        rosters.bound = options.universes;
        return actual.useArtifactListRememberedView(options);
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

describe("ArtifactList roster universes", () => {
  it("fits its remembered owner and tag filters to the org rosters it reads", () => {
    rosters.read = {
      filters: {
        members: new Set([rosterCoverage<ArtifactListFilters>("owners")]),
        status: RememberedUniverseStatus.Complete,
      },
    };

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
        storageKey={null}
      />,
      { wrapper: withPageUrlNavigation(AppCoreStoryProviders) }
    );

    expect(rosters.bound).toBe(rosters.read);
  });
});
