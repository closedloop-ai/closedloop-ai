import { DocumentType, IssueStatus } from "@repo/api/src/types/document";
import { getDocumentRoute } from "@repo/app/documents/lib/document-navigation";
import {
  createDocumentsListFixtureServer,
  type DocumentsListFixtureServer,
} from "@repo/app/documents/test-fixtures/documents-list-fixture-server";
import { LIST_TOOLBAR_SEARCH_LABEL } from "@repo/app/shared/components/list-toolbar-copy";
import {
  createMockDocument,
  TEST_USER,
} from "@repo/app/shared/test-fixtures/documents";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { createMemoryRouteWrapper } from "@repo/app/test/mocks/route-wrapper";
import type { QueryClient } from "@tanstack/react-query";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IssuesView } from "../issues-view";

const SECOND_USER = {
  ...TEST_USER,
  email: "grace@example.com",
  firstName: "Grace",
  id: "user-2",
  lastName: "Hopper",
};
const FIRST_OWNER_PATTERN = new RegExp(
  `${TEST_USER.firstName} ${TEST_USER.lastName}`
);
const ISSUES = [
  createMockDocument({
    assignee: TEST_USER,
    assigneeId: TEST_USER.id,
    id: "issue-1",
    slug: "ISS-1",
    status: IssueStatus.Backlog,
    title: "First issue",
    type: DocumentType.Feature,
    updatedAt: new Date("2026-10-18T00:00:00.000Z"),
  }),
  createMockDocument({
    assignee: SECOND_USER,
    assigneeId: SECOND_USER.id,
    id: "issue-2",
    slug: "ISS-2",
    status: IssueStatus.InProgress,
    title: "Second issue",
    type: DocumentType.Feature,
    updatedAt: new Date("2026-10-18T00:00:00.000Z"),
  }),
];

const BOTTOM_NAV_RESERVATION_SELECTOR = String.raw`.max-md\:pb-14`;

const api = vi.hoisted(() => ({
  current: undefined as DocumentsListFixtureServer | undefined,
}));
vi.mock("@repo/app/artifacts/hooks/use-artifact-list-roster-universes", () => ({
  useArtifactListRosterUniverses: () => undefined,
}));
vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabled: () => false,
  useFeatureFlagEnabledOptional: () => false,
  useFeatureFlagGate: () => ({ enabled: false, isReady: true }),
  useFeatureFlagGateOptional: () => ({ enabled: false, isReady: true }),
}));
vi.mock("@repo/app/tags/components/tag-picker", () => ({
  TagPicker: () => null,
}));
vi.mock("@repo/app/shared/api/use-api-client", () => ({
  useApiClient: () => ({
    get: (path: string) => api.current?.get(path),
    post: vi.fn(),
  }),
}));
vi.mock("@repo/app/documents/hooks/use-documents", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@repo/app/documents/hooks/use-documents")
  >()),
  useUpdateDocument: () => ({ mutate: vi.fn(), mutateAsync: vi.fn() }),
}));
vi.mock("@repo/app/shared/hooks/use-table-page-size-options", () => ({
  useTablePageSizeOptions: () => ({
    isExtendedLadderEnabled: false,
    isReady: true,
    options: [25, 50, 100],
    pageSize: 25,
  }),
}));
vi.mock(
  "@repo/app/documents/hooks/use-favorite-artifact-ids",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@repo/app/documents/hooks/use-favorite-artifact-ids")
    >()),
    usePendingFavoriteArtifactIds: () => new Set<string>(),
  })
);
vi.mock("@repo/app/documents/hooks/use-artifact-favorites", () => ({
  useFavoriteArtifacts: () => ({ data: [], isError: false, isLoading: false }),
  useIsFavoriteArtifact: () => false,
  useToggleFavoriteArtifact: () => ({ mutate: vi.fn() }),
}));
vi.mock("@repo/app/documents/hooks/use-related-sessions", () => ({
  useRelatedSessionsPage: () => ({ data: undefined, isLoading: false }),
}));
vi.mock("@repo/app/shared/hooks/use-artifact-collaborators", () => ({
  useArtifactCollaborators: () => ({ data: undefined, isLoading: false }),
}));
vi.mock("@repo/app/artifacts/hooks/use-artifact-linked-branches", () => ({
  useArtifactLinkedBranches: () => ({
    data: undefined,
    isFetching: false,
    hasSettledRead: () => false,
  }),
}));
vi.mock(
  "@repo/app/documents/components/documents-prototype-custom-fields",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@repo/app/documents/components/documents-prototype-custom-fields")
    >()),
    useDocumentsPrototypeCustomFields: () => ({
      columns: [],
      definitionsLoaded: true,
      fields: [],
      renderCell: () => undefined,
      renderDialog: () => null,
    }),
    documentCustomFieldCreationValues: () => ({}),
  })
);
vi.mock("@repo/app/artifacts/components/artifact-summary", () => ({
  ArtifactSummary: () => null,
}));
vi.mock("@repo/app/artifacts/components/artifact-list-bulk-actions", () => ({
  ArtifactListBulkActions: () => null,
}));
vi.mock("@repo/app/users/hooks/use-users", () => ({
  useCurrentUser: () => ({ data: TEST_USER }),
}));
vi.mock("@repo/app/users/hooks/use-org-users-as-popover-users", async () => {
  const { TEST_USER: firstUser } = await import(
    "@repo/app/shared/test-fixtures/documents"
  );
  const { getUserDisplayName, getUserInitials } = await import(
    "@repo/app/shared/lib/user-utils"
  );
  const roster = [
    firstUser,
    { ...firstUser, firstName: "Grace", id: "user-2", lastName: "Hopper" },
  ].map((user) => ({
    email: user.email,
    id: user.id,
    initials: getUserInitials(user.firstName, user.lastName),
    name: getUserDisplayName(user),
  }));
  return { useOrgUsersAsPopoverUsers: () => roster };
});
vi.mock("@repo/app/shared/hooks/use-sort-params", () => ({
  useSortParams: () => ({
    clearSort: vi.fn(),
    setSort: vi.fn(),
    sortBy: null,
    sortDir: "asc",
  }),
}));
vi.mock("@repo/app/shared/hooks/use-scroll-restore", () => ({
  useScrollRestore: () => undefined,
}));
vi.mock("@repo/app/shared/hooks/use-view-state-key", () => ({
  useViewStateKey: (key: string) => key,
}));
vi.mock("@repo/app/shared/hooks/use-view-state-persistence", async () => {
  const { useState } = await import("react");
  return {
    useViewStatePersistence: <Value,>(_key: string, initial: Value) => {
      const [value, setValue] = useState(initial);
      return [value, setValue, vi.fn()] as const;
    },
  };
});
vi.mock("@repo/navigation/use-org-path", () => ({
  useOrgPath: () => (path: string) => path,
}));
vi.mock("@repo/navigation/link", () => ({
  Link: (props: ComponentProps<"a">) => <a {...props} />,
}));
vi.mock(
  "@repo/app/issues/components/issue-creation/issue-creation-dialog",
  () => ({ IssueCreationDialog: () => null })
);
vi.mock("@closedloop-ai/design-system/components/ui/tooltip", async () => {
  const { mockTooltipModule } = await import("@repo/app/test/mocks/tooltip");
  return mockTooltipModule();
});

let restoreWidth: (() => void) | undefined;

beforeEach(() => {
  restoreWidth = stubContainerWidthPx(1440);
  api.current = createDocumentsListFixtureServer(ISSUES);
});

afterEach(() => {
  globalThis.window.history.replaceState({}, "", "/");
  restoreWidth?.();
  restoreWidth = undefined;
});

describe("Desktop Issues host selection reconciliation", () => {
  it("prunes group collapse and filter-empty selection through the shared index", async () => {
    const { queryClient } = mountIssues();
    await rowShown("issue-1");
    expect(
      screen.queryByRole("textbox", { name: LIST_TOOLBAR_SEARCH_LABEL })
    ).toBeNull();
    openRadixMenu(screen.getByLabelText("Owner column options"));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Group" }));
    await waitFor(() => groupToggle(FIRST_OWNER_PATTERN));
    await rowShown("issue-1");
    await rowShown("issue-2");
    selectIssue("issue-1");
    selectIssue("issue-2", true);
    fireEvent.click(groupToggle(FIRST_OWNER_PATTERN));
    fireEvent.click(groupToggle(FIRST_OWNER_PATTERN));
    await rowShown("issue-1");
    expect(issueRow("issue-1").getAttribute("aria-selected")).toBe("false");
    expect(issueRow("issue-2").getAttribute("aria-selected")).toBe("true");

    await showIssues(queryClient, []);
    await waitFor(() =>
      expect(document.querySelector('[data-grid-row-id="issue-1"]')).toBeNull()
    );
    await showIssues(queryClient, ISSUES);
    await rowShown("issue-1");
    await rowShown("issue-2");
    expect(issueRow("issue-1").getAttribute("aria-selected")).toBe("false");
    expect(issueRow("issue-2").getAttribute("aria-selected")).toBe("false");
  });
});

describe("Desktop Issues host bottom-nav reservation", () => {
  it("renders the shared list without the web bottom-nav padding", async () => {
    mountIssues();
    await rowShown("issue-1");

    expect(issueRow("issue-1")).toBeTruthy();
    expect(document.querySelector(BOTTOM_NAV_RESERVATION_SELECTOR)).toBeNull();
  });
});

describe("Desktop Issues host row open", () => {
  it("opens the issue in the app instead of the system browser", async () => {
    const open = vi.spyOn(globalThis.window, "open").mockReturnValue(null);
    try {
      const { navigation } = mountIssues();
      await rowShown("issue-1");
      const lead =
        issueRow("issue-1").querySelector<HTMLAnchorElement>("a[href]");
      if (!lead) {
        throw new Error("Expected issue-1 lead link");
      }
      expect(lead.getAttribute("target")).toBeNull();
      fireEvent.click(lead);

      expect(navigation.getCurrentHref()).toBe(
        getDocumentRoute({ slug: "ISS-1", type: DocumentType.Feature })
      );
      expect(open).not.toHaveBeenCalled();
    } finally {
      open.mockRestore();
    }
  });
});

function mountIssues(ui: ReactNode = <IssuesView />) {
  const route = createMemoryRouteWrapper("/issues");
  return {
    ...render(ui, { wrapper: route.wrapper }),
    navigation: route.navigation,
    queryClient: route.queryClient,
  };
}

async function showIssues(
  queryClient: QueryClient,
  documents: typeof ISSUES
): Promise<void> {
  api.current?.setRows(documents);
  await act(async () => {
    await queryClient.invalidateQueries();
  });
}

async function rowShown(id: string): Promise<void> {
  await waitFor(() => issueRow(id));
}

function issueRow(id: string): HTMLElement {
  const row = document.querySelector<HTMLElement>(`[data-grid-row-id="${id}"]`);
  if (!row) {
    throw new Error(`Expected issue row ${id}`);
  }
  return row;
}

function selectIssue(id: string, additive = false): void {
  const cell = issueRow(id).querySelector<HTMLElement>(
    '[data-column-id="updated"]'
  );
  if (!cell) {
    throw new Error(`Expected selectable issue cell ${id}`);
  }
  fireEvent.click(cell, { ctrlKey: additive });
}

function groupToggle(name: RegExp): HTMLElement {
  const toggle = screen
    .getAllByRole("button", { name })
    .find((candidate) => candidate.hasAttribute("aria-expanded"));
  if (!toggle) {
    throw new Error(`Expected group toggle ${name.source}`);
  }
  return toggle;
}

function openRadixMenu(trigger: HTMLElement): void {
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
}
