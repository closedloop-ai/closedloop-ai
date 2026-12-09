// @vitest-environment jsdom

import { DocumentType, IssueStatus } from "@repo/api/src/types/document";
import {
  ArtifactList,
  type ArtifactListProps,
} from "@repo/app/artifacts/components/artifact-list";
import { ArtifactKind } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { GRID_TABLE_V2_NARROW_VIEWPORT_QUERY } from "@repo/design-system/lib/grid-table-v2-responsive";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ISS-14491 AC-8: exercise the retained grid at phone width.
const NARROW_LIST_WIDTH_PX = 390;

vi.mock("@repo/app/documents/hooks/use-documents", () => ({
  useDocuments: () => ({
    data: [],
    isLoading: false,
    isFetching: false,
    isError: false,
    refetch: vi.fn(),
  }),
  useBatchUpdateStatus: () => ({ isPending: false, mutateAsync: vi.fn() }),
  useUpdateDocument: () => ({ mutate: vi.fn(), mutateAsync: vi.fn() }),
}));
vi.mock("@repo/app/artifacts/components/artifact-summary", () => ({
  ArtifactSummary: () => null,
}));
let restoreWidth: (() => void) | undefined;

beforeEach(() => {
  window.history.replaceState({}, "", "/org/documents");
  localStorage.clear();
  restoreWidth = stubContainerWidthPx(NARROW_LIST_WIDTH_PX);
});

afterEach(() => {
  cleanup();
  restoreWidth?.();
  restoreWidth = undefined;
  vi.unstubAllGlobals();
});

const CASES = [
  { label: "Documents", kind: ArtifactKind.Document, type: DocumentType.Doc },
  { label: "Issues", kind: ArtifactKind.Issue, type: DocumentType.Feature },
] as const;

describe.each(CASES)(
  "ISS-14491 $label narrow grid hierarchy",
  ({ kind, label, type }) => {
    const fixture = (id: string, parentArtifactId?: string) =>
      createMockDocument({
        id,
        projectId: "11111111-1111-4111-8111-111111111111",
        title: `ISS-13467 ${label} ${id}`,
        type,
        updatedAt: new Date(),
        ...(parentArtifactId ? { parentArtifactId } : {}),
      });

    it("keeps the parent's disclosure in the lead cell and toggles the child row", async () => {
      const parent = fixture("parent");
      const child = fixture("child", parent.id);
      const leaf = fixture("leaf");
      renderList({ documents: [parent, child, leaf], kind, nestedRows: true });
      expect(await screen.findByText(parent.title)).toBeInTheDocument();

      const parentRow = row(parent.id);
      const disclosure = parentRow.querySelector(
        "[data-grid-lead-cell] [data-grid-tree-disclosure]"
      );
      if (!disclosure) {
        throw new Error("Missing the narrow parent disclosure");
      }
      expect(
        row(leaf.id).querySelector("[data-grid-tree-disclosure]")
      ).toBeNull();
      const wasExpanded = parentRow.getAttribute("aria-expanded") === "true";
      fireEvent.click(disclosure);
      await waitFor(() =>
        expect(parentRow).toHaveAttribute("aria-expanded", String(!wasExpanded))
      );
      expect(Boolean(queryRow(child.id))).toBe(!wasExpanded);
    });

    it("renders flat rows without a tree lead", async () => {
      const first = fixture("first");
      renderList({ documents: [first], kind, nestedRows: false });
      expect(await screen.findByText(first.title)).toBeInTheDocument();

      expect(row(first.id).querySelector("[data-grid-tree-lead]")).toBeNull();
    });
  }
);

it.each([true, false])(
  "ISS-14493 IL-20 renders the compact slug inside the production Issues title link only with opt-in %s",
  async (optIn) => {
    const matchMedia = globalThis.matchMedia;
    vi.stubGlobal("innerWidth", NARROW_LIST_WIDTH_PX);
    vi.stubGlobal("matchMedia", (query: string) => ({
      ...matchMedia(query),
      matches: query === GRID_TABLE_V2_NARROW_VIEWPORT_QUERY,
    }));
    const issue = createMockDocument({
      slug: "ISS-42",
      status: IssueStatus.Backlog,
      title: "Fix the schedule",
      type: DocumentType.Feature,
    });
    renderList({
      collapsePinnedLead: optIn
        ? { width: 100, scrollport: document.createElement("div") }
        : undefined,
      documents: [issue],
      kind: ArtifactKind.Issue,
      nestedRows: false,
    });

    const grid = await screen.findByRole("grid");
    const titleLink = await within(grid).findByRole("link", {
      name: (name) => name.includes(issue.title),
    });
    expect(grid.hasAttribute("data-grid-lead-collapse")).toBe(optIn);
    const compactText = titleLink.querySelector(
      "[data-grid-lead-compact-text]"
    );
    expect(compactText?.textContent ?? null).toBe(optIn ? issue.slug : null);
  }
);

function renderList({
  collapsePinnedLead,
  documents,
  enabledFlags,
  kind,
  nestedRows,
}: {
  collapsePinnedLead?: ArtifactListProps["collapsePinnedLead"];
  documents: ReturnType<typeof createMockDocument>[];
  enabledFlags?: string[];
  kind: typeof ArtifactKind.Document | typeof ArtifactKind.Issue;
  nestedRows: boolean;
}) {
  const navigation = createMemoryNavigation({
    initialPath: "/org/documents",
    orgSlug: "org",
  });
  render(
    <AppCoreStoryProviders
      apiRoutes={[]}
      enabledFlags={enabledFlags}
      navigationAdapter={navigation.adapter}
    >
      <ArtifactList
        artifactKind={kind}
        collapsePinnedLead={collapsePinnedLead}
        documents={documents}
        editHandlers={{}}
        isError={false}
        isFetching={false}
        isLoading={false}
        nestedRows={nestedRows}
        refetch={vi.fn()}
        searchParams={{}}
        setScrollContainer={vi.fn()}
        sortPersistenceKey={null}
        storageKey={null}
      />
    </AppCoreStoryProviders>
  );
}

function row(artifactId: string): HTMLElement {
  const element = queryRow(artifactId);
  if (!element) {
    throw new Error(`Missing grid row ${artifactId}`);
  }
  return element;
}

function queryRow(artifactId: string) {
  return globalThis.document.querySelector<HTMLElement>(
    `[data-grid-row][data-grid-row-id="${artifactId}"]`
  );
}
