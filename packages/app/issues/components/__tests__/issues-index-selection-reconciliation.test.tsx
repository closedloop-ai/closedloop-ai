// @vitest-environment jsdom

import { DocumentType, IssueStatus } from "@repo/api/src/types/document";
import {
  createDocumentsListFixtureServer,
  type DocumentsListFixtureServer,
} from "@repo/app/documents/test-fixtures/documents-list-fixture-server";
import { IssuesIndexView } from "@repo/app/issues/components/issues-index-view";
import { selectionSentence } from "@repo/app/shared/components/generic-artifact-surface/bulk-action-bar";
import { HeaderPrimaryAction } from "@repo/app/shared/components/header-primary-action";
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
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

const api = vi.hoisted(() => ({
  current: undefined as DocumentsListFixtureServer | undefined,
}));
const bulkDescriptors = vi.hoisted(() => vi.fn(() => []));
const enabledFlags = vi.hoisted(() => new Set<string>());
vi.mock("@repo/app/artifacts/hooks/use-artifact-list-roster-universes", () => ({
  useArtifactListRosterUniverses: () => undefined,
}));
vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabled: (key: string) => enabledFlags.has(key),
  useFeatureFlagEnabledOptional: (key: string) => enabledFlags.has(key),
  useFeatureFlagGate: () => ({ enabled: false, isReady: true }),
  useFeatureFlagGateOptional: () => ({ enabled: false, isReady: true }),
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
vi.mock("@repo/app/documents/components/table/documents-bulk-actions", () => ({
  useDocumentsBulkActionDescriptors: bulkDescriptors,
}));
vi.mock("@repo/app/documents/hooks/use-delete-row-item", () => ({
  useDeleteRowItem: () => vi.fn(),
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
  Link: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock("../issue-creation/issue-creation-dialog", () => ({
  IssueCreationDialog: () => null,
}));
vi.mock("@repo/design-system/components/ui/tooltip", async () => {
  const { mockTooltipModule } = await import("@repo/app/test/mocks/tooltip");
  return mockTooltipModule();
});

let restoreWidth: (() => void) | undefined;

function mountIssues(ui: ReactNode = <IssuesIndexView />) {
  const route = createMemoryRouteWrapper("/issues");
  return {
    ...render(ui, { wrapper: route.wrapper }),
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

beforeEach(() => {
  enabledFlags.clear();
  bulkDescriptors.mockClear();
  restoreWidth = stubContainerWidthPx(1440);
  api.current = createDocumentsListFixtureServer(ISSUES);
});

afterEach(() => {
  globalThis.window.history.replaceState({}, "", "/");
  restoreWidth?.();
  restoreWidth = undefined;
});

describe("IssuesIndexView selection reconciliation", () => {
  it("prunes a collapsed owner band and clears selection when an emptied read unmounts results", async () => {
    const user = userEvent.setup();
    const { queryClient } = mountIssues();
    await rowShown("issue-1");
    await user.click(screen.getByLabelText("Owner column options"));
    await user.click(screen.getByRole("menuitem", { name: "Group" }));

    await waitFor(() => groupToggle(FIRST_OWNER_PATTERN));
    await rowShown("issue-1");
    await rowShown("issue-2");
    selectIssue("issue-1");
    selectIssue("issue-2", true);
    await user.click(groupToggle(FIRST_OWNER_PATTERN));
    await user.click(groupToggle(FIRST_OWNER_PATTERN));
    await rowShown("issue-1");
    expect(issueRow("issue-1")).toHaveAttribute("aria-selected", "false");
    expect(issueRow("issue-2")).toHaveAttribute("aria-selected", "true");

    await showIssues(queryClient, []);
    await waitFor(() =>
      expect(document.querySelector('[data-grid-row-id="issue-1"]')).toBeNull()
    );
    await showIssues(queryClient, ISSUES);
    await rowShown("issue-1");
    await rowShown("issue-2");
    expect(issueRow("issue-1")).toHaveAttribute("aria-selected", "false");
    expect(issueRow("issue-2")).toHaveAttribute("aria-selected", "false");
  });
});

// (shared toolbar).
describe("IssuesIndexView search box", () => {
  it("renders no search box", async () => {
    mountIssues();
    await rowShown("issue-1");

    expect(issueRow("issue-1")).toBeInTheDocument();
    expect(
      screen.queryByRole("textbox", { name: LIST_TOOLBAR_SEARCH_LABEL })
    ).toBeNull();
  });
});

describe("IssuesIndexView selection announcer", () => {
  it("opts the Issues bulk host into its Issues-only No priority action", async () => {
    mountIssues();
    await rowShown("issue-1");
    selectIssue("issue-1");
    expect(screen.getByRole("toolbar")).toBeInTheDocument();
    expect(bulkDescriptors).toHaveBeenCalledWith(
      expect.any(Array),
      ["issue-1"],
      undefined,
      true
    );
  });

  it("mounts exactly one polite selection region, the shell's", async () => {
    mountIssues();
    await rowShown("issue-1");
    await rowShown("issue-2");
    selectIssue("issue-1");
    selectIssue("issue-2", true);

    const regions = document.querySelectorAll('output[aria-live="polite"]');
    expect(regions).toHaveLength(1);

    const railLabel = screen.getByRole("toolbar").getAttribute("aria-label");
    expect(railLabel).toBe(selectionSentence(2));
    expect(regions[0]?.textContent).toBe(railLabel);
  });
});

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

vi.mock("@repo/app/tags/hooks/use-tags", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@repo/app/tags/hooks/use-tags")>()),
  useTags: () => ({ data: [], isLoading: false, isError: false }),
  useApplyTag: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useRemoveTag: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateTag: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useCreateTag: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

describe("IssuesIndexView header action", () => {
  it("renders the shared header primary action, so its size matches every list page", () => {
    const reference = render(
      <HeaderPrimaryAction label="Reference" onClick={vi.fn()} />
    );
    const referenceClass = reference.getByRole("button").className;
    reference.unmount();
    mountIssues(
      <IssuesIndexView
        renderHeader={(action) => <div data-testid="page-header">{action}</div>}
      />
    );
    // ISS-14493 IL-5: the inline add row also reads "Add issue" now.
    expect(
      within(screen.getByTestId("page-header")).getByRole("button", {
        name: "Add issue",
      }).className
    ).toBe(referenceClass);
  });
});
