// @vitest-environment jsdom

import {
  ArtifactList,
  type ArtifactListProps,
} from "@repo/app/artifacts/components/artifact-list";
import { noResultsTitle } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-empty-copy";
import type {
  ArtifactListHostRendering,
  ArtifactListShellController,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-shell-content";
import { ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import { withPageUrlNavigation } from "@repo/app/shared/test-fixtures/page-url-navigation";
import { createWrapper } from "@repo/app/shared/test-utils";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  documents: vi.fn(),
  favorites: vi.fn(),
  user: vi.fn(),
  summary: vi.fn(),
  costs: vi.fn(),
  retryFavorites: vi.fn(),
  retryUser: vi.fn(),
  retryDocuments: vi.fn(),
}));
vi.mock("@repo/app/artifacts/hooks/use-artifact-list-roster-universes", () => ({
  useArtifactListRosterUniverses: () => undefined,
}));
vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabled: (key: string) =>
    key === ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY,
  useFeatureFlagEnabledOptional: () => false,
  useFeatureFlagGateOptional: () => ({
    enabled: false,
    isReady: true,
    isResolved: true,
  }),
}));
vi.mock("@repo/app/shared/hooks/use-artifact-collaborators", () => ({
  useArtifactCollaborators: () => ({ data: new Map(), isLoading: false }),
}));
vi.mock("@repo/app/artifacts/hooks/use-artifact-linked-branches", () => ({
  useArtifactLinkedBranches: () => ({
    data: undefined,
    isFetching: false,
    hasSettledRead: () => false,
  }),
}));
vi.mock("../../hooks/use-artifact-favorites", () => ({
  useFavoriteArtifacts: mocks.favorites,
  useToggleFavoriteArtifact: () => ({ mutate: vi.fn() }),
}));
vi.mock("@repo/app/users/hooks/use-users", () => ({
  useCurrentUser: mocks.user,
}));
vi.mock("../../hooks/use-documents", () => ({
  useBatchUpdateStatus: () => ({ isPending: false, mutateAsync: vi.fn() }),
  useDocuments: (...args: unknown[]) => {
    mocks.documents(...args);
    return {
      data: [],
      isLoading: false,
      isFetching: false,
      isError: false,
      refetch: mocks.retryDocuments,
    };
  },
  useUpdateDocument: () => ({ mutate: vi.fn(), mutateAsync: vi.fn() }),
}));
vi.mock("../../hooks/use-related-sessions", () => ({
  useRelatedSessionsPage: () => ({ data: undefined, isLoading: false }),
}));
vi.mock("../../hooks/use-documents-summary", () => ({
  useDocumentsSummary: mocks.summary,
}));
vi.mock("../../hooks/use-documents-costs", () => ({
  useDocumentsCosts: mocks.costs,
}));
vi.mock("../documents-prototype-custom-fields", () => ({
  useDocumentsPrototypeCustomFields: () => ({
    columns: [],
    fields: [],
    renderCell: () => undefined,
    renderDialog: () => null,
  }),
  documentCustomFieldCreationValues: () => ({}),
}));
vi.mock("@repo/app/shared/hooks/use-sort-params", () => ({
  useSortParams: () => ({
    sortBy: null,
    sortDir: "asc",
    setSort: vi.fn(),
    clearSort: vi.fn(),
  }),
}));
vi.mock("@repo/navigation/use-navigation", () => ({
  useNavigation: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@repo/navigation/use-org-path", () => ({
  useOrgPath: () => (path: string) => path,
}));
vi.mock(
  "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-shells",
  async () => {
    const { withArtifactListEmptyState } = await import(
      "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-empty-state"
    );
    return {
      GenericArtifactListView: ({
        controller,
        host,
      }: {
        controller: ArtifactListShellController;
        host: ArtifactListHostRendering;
      }) => (
        <>
          <button
            onClick={() =>
              controller.setFilters((filters) => ({
                ...filters,
                favoritesOnly: true,
              }))
            }
            type="button"
          >
            Favorites
          </button>
          <button
            onClick={() =>
              controller.setFilters((filters) => ({
                ...filters,
                mineOnly: true,
              }))
            }
            type="button"
          >
            Mine
          </button>
          {host.summary}
          {host.loadingRowsLabel ? <span>{host.loadingRowsLabel}</span> : null}
          {withArtifactListEmptyState(host).resultsState ??
            controller.displayedArtifacts.map((artifact) => (
              <div key={artifact.id}>{artifact.title}</div>
            ))}
          {host.resultsNotice}
        </>
      ),
    };
  }
);

const document = createMockDocument({
  id: "document-1",
  title: "Actual document",
  assigneeId: "user-1",
  updatedAt: new Date(),
  createdAt: new Date(),
});
function mount(overrides: Partial<ArtifactListProps> = {}) {
  const props: ArtifactListProps = {
    documents: [document],
    isLoading: false,
    isFetching: false,
    isError: false,
    refetch: mocks.retryDocuments,
    editHandlers: {},
    setScrollContainer: vi.fn(),
    searchParams: {},
    sortPersistenceKey: null,
    storageKey: null,
    ...overrides,
  };
  return render(<ArtifactList {...props} />, {
    wrapper: withPageUrlNavigation(createWrapper()),
  });
}
beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState({}, "", "/");
  localStorage.clear();
  mocks.favorites.mockReturnValue({
    data: [],
    isPending: false,
    isFetching: false,
    isError: false,
    refetch: mocks.retryFavorites,
  });
  mocks.user.mockReturnValue({
    data: { id: "user-1", firstName: "Ada", lastName: "Lovelace" },
    isPending: false,
    isFetching: false,
    isError: false,
    refetch: mocks.retryUser,
  });
  // The same empty `favoritesOnly` population the costs read below describes:
  // no matching document, so the per-artifact cost card (ISS-14621) has no
  // count to divide by.
  mocks.summary.mockImplementation(
    (params: Record<string, unknown> | undefined) => {
      const count = params?.favoritesOnly ? 0 : 1;
      return {
        data: {
          total: count,
          producedByAgentSessions: count,
          updatedInWindow: count,
        },
        isLoading: false,
        isError: false,
      };
    }
  );
  mocks.costs.mockImplementation(
    (
      _window: unknown,
      _options: unknown,
      scope: Record<string, unknown> | undefined
    ) => ({
      data: {
        totalEstimatedCost: scope?.favoritesOnly ? 0 : 1,
        medianEstimatedCost: scope?.favoritesOnly ? undefined : 1,
      },
      isLoading: false,
      isError: false,
    })
  );
});
describe("production list dependent filters", () => {
  for (const filter of ["Favorites", "Mine"]) {
    for (const pending of [true, false]) {
      it(`${filter} withholds empty metrics when its supporting read is ${pending ? "pending" : "failed"}`, () => {
        const dependent = filter === "Favorites" ? mocks.favorites : mocks.user;
        const retry =
          filter === "Favorites" ? mocks.retryFavorites : mocks.retryUser;
        dependent.mockReturnValue({
          data: undefined,
          isPending: pending,
          isFetching: pending,
          isError: !pending,
          refetch: retry,
        });
        mount();
        expect(screen.getByText("Actual document")).toBeTruthy();
        fireEvent.click(screen.getByRole("button", { name: filter }));
        expect(screen.queryByText("$0.00")).toBeNull();
        expect(screen.queryByText("0")).toBeNull();
        expect(serverRead(mocks.costs)?.[1]).toEqual({ enabled: false });
        if (pending) {
          expect(screen.getByText("Loading documents…")).toBeTruthy();
        } else {
          expect(screen.getByText("Couldn't load documents")).toBeTruthy();
          expect(screen.queryByText(noResultsTitle("documents"))).toBeNull();
          fireEvent.click(screen.getByRole("button", { name: "Try again" }));
          expect(retry).toHaveBeenCalledTimes(1);
        }
      });
    }
  }
  it("renders a real empty Favorites result after its supporting read succeeds", () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Favorites" }));
    expect(screen.getByText(noResultsTitle("documents"))).toBeTruthy();
    expect(screen.getByText("$0.00")).toBeTruthy();
    expect(serverRead(mocks.costs)?.[1]).toEqual({ enabled: true });
  });
});

it("issues no population read on a paged default view with both cost cards visible", () => {
  mount();
  expect(mocks.costs).toHaveBeenCalled();
  expect(mocks.documents).not.toHaveBeenCalled();
});

function serverRead(mock: { mock: { calls: unknown[][] } }) {
  return mock.mock.calls.at(-1);
}
