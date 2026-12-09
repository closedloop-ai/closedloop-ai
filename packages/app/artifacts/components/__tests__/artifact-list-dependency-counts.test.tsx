// @vitest-environment jsdom

import { DocumentType, IssueStatus } from "@repo/api/src/types/document";
import { ArtifactList } from "@repo/app/artifacts/components/artifact-list";
import { ISSUE_DEPENDENCIES_COLUMN_ID } from "@repo/app/artifacts/lib/artifact-dependency-counts";
import { ISSUES_V2_LIST_CONFIG } from "@repo/app/issues/lib/issues-v2-list-config";
import type {
  ArtifactListHostRendering,
  ArtifactListShellController,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-shell-content";
import { ArtifactKind } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const captured = vi.hoisted(() => ({
  controller: undefined as ArtifactListShellController | undefined,
  host: undefined as ArtifactListHostRendering | undefined,
}));
vi.mock("@repo/app/artifacts/hooks/use-artifact-list-roster-universes", () => ({
  useArtifactListRosterUniverses: () => undefined,
}));
vi.mock("@repo/app/shared/hooks/use-artifact-collaborators", () => ({
  useArtifactCollaborators: () => ({ data: undefined, isFetching: false }),
}));
vi.mock("@repo/app/documents/hooks/use-related-sessions", () => ({
  useRelatedSessionsPage: () => ({ data: undefined, isFetching: false }),
}));
vi.mock("@repo/app/documents/hooks/use-artifact-favorites", () => ({
  useFavoriteArtifacts: () => ({
    data: [],
    isPending: false,
    isFetching: false,
    isError: false,
    refetch: vi.fn(),
  }),
  useIsFavoriteArtifact: () => false,
  useToggleFavoriteArtifact: () => ({ mutate: vi.fn() }),
}));
vi.mock("@repo/app/users/hooks/use-users", () => ({
  useCurrentUser: () => ({
    data: { id: "user-1", firstName: "Ada", lastName: "Lovelace" },
    isPending: false,
    isFetching: false,
    isError: false,
    refetch: vi.fn(),
  }),
}));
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
vi.mock(
  "@repo/app/documents/components/documents-prototype-custom-fields",
  () => ({
    useDocumentsPrototypeCustomFields: () => ({
      columns: [],
      fields: [],
      renderCell: () => undefined,
      renderDialog: () => null,
    }),
    documentCustomFieldCreationValues: () => ({}),
  })
);
vi.mock("@repo/app/shared/hooks/use-sort-params", () => ({
  useSortParams: () => ({
    sortBy: null,
    sortDir: "asc",
    setSort: vi.fn(),
    clearSort: vi.fn(),
  }),
}));
vi.mock("@repo/navigation/use-navigation", () => ({
  useNavigation: () => ({ navigate: vi.fn() }),
}));
vi.mock("@repo/navigation/use-org-path", () => ({
  useOrgPath: () => (path: string) => path,
}));
vi.mock(
  "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-shells",
  () => ({
    GenericArtifactListView: (props: {
      controller: ArtifactListShellController;
      host: ArtifactListHostRendering;
    }) => {
      captured.controller = props.controller;
      captured.host = props.host;
      return null;
    },
  })
);

const ISSUE_1 = "issue-1";
const ISSUE_2 = "issue-2";

function issue(id: string, dependencyCount?: number) {
  return {
    ...createMockDocument({
      id,
      type: DocumentType.Feature,
      slug: id.toUpperCase(),
      status: IssueStatus.Backlog,
    }),
    ...(dependencyCount === undefined ? {} : { dependencyCount }),
  };
}

function mount(v2: boolean, counts: (number | undefined)[] = []) {
  render(
    <ArtifactList
      additionalColumns={
        v2 ? ISSUES_V2_LIST_CONFIG.additionalColumns : undefined
      }
      artifactKind={ArtifactKind.Issue}
      defaultVisibleColumnIds={
        v2 ? ISSUES_V2_LIST_CONFIG.defaultVisibleColumnIds : undefined
      }
      documents={[issue(ISSUE_1, counts[0]), issue(ISSUE_2, counts[1])]}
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
    { wrapper: AppCoreStoryProviders }
  );
  const controller = captured.controller;
  const host = captured.host;
  if (!(controller && host?.renderCell)) {
    throw new Error("GenericArtifactListView was not rendered");
  }
  const renderCell = host.renderCell;
  const cell = (index: number): ReactNode => {
    const artifact = controller.artifacts[index];
    if (!artifact) {
      throw new Error(`No row ${index}`);
    }
    return renderCell(ISSUE_DEPENDENCIES_COLUMN_ID, artifact);
  };
  return { controller, cell };
}

beforeEach(() => {
  captured.controller = undefined;
  captured.host = undefined;
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, "", "/");
});

describe("Issues v2 Dependencies column (ISS-13603)", () => {
  it("shows the column on the v2 list", () => {
    const { controller } = mount(true);

    expect(
      controller.configuredColumns.some(
        (column) => column.id === ISSUE_DEPENDENCIES_COLUMN_ID
      )
    ).toBe(true);
    expect(controller.visibleColumnIds.has(ISSUE_DEPENDENCIES_COLUMN_ID)).toBe(
      true
    );
  });

  it("renders each row's own count from the list read, including a real zero", () => {
    const { cell } = mount(true, [3, 0]);

    render(<div data-testid="row-1">{cell(0)}</div>);
    render(<div data-testid="row-2">{cell(1)}</div>);

    expect(screen.getByTestId("row-1")).toHaveTextContent("3");
    expect(screen.getByTestId("row-2")).toHaveTextContent("0");
  });

  it("renders the shared Unavailable value, never 0, for a row with no count", () => {
    const { cell } = mount(true, [2, undefined]);

    render(<div data-testid="row-2">{cell(1)}</div>);

    expect(screen.getByTestId("row-2")).not.toHaveTextContent("0");
    expect(screen.getByTitle("Unavailable")).toBeInTheDocument();
  });

  it("renders Unavailable for a served value that is not a count", () => {
    const { cell } = mount(true, [-1, 1.5]);

    render(<div data-testid="row-1">{cell(0)}</div>);
    render(<div data-testid="row-2">{cell(1)}</div>);

    expect(screen.getAllByTitle("Unavailable")).toHaveLength(2);
    expect(screen.getByTestId("row-1")).not.toHaveTextContent("-1");
    expect(screen.getByTestId("row-2")).not.toHaveTextContent("1.5");
  });

  it("leaves the flag-off list without the column", () => {
    const { controller } = mount(false);

    expect(
      controller.configuredColumns.some(
        (column) => column.id === ISSUE_DEPENDENCIES_COLUMN_ID
      )
    ).toBe(false);
    expect(controller.visibleColumnIds.has(ISSUE_DEPENDENCIES_COLUMN_ID)).toBe(
      false
    );
  });
});
