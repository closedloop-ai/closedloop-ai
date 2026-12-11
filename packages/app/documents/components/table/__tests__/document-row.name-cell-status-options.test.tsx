import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import {
  DOCUMENT_STATUS_OPTIONS,
  DocumentStatus,
  DocumentType,
  ISSUE_STATUS_OPTIONS,
  IssueStatus,
} from "@repo/api/src/types/document";
import { render } from "@repo/app/shared/test-fixtures/render-with-nav";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock(
  "@repo/app/documents/hooks/use-artifact-favorites",
  async () => await import("./__mocks__/use-artifact-favorites")
);

vi.mock("@repo/design-system/components/ui/tooltip", () => ({
  Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipContent: ({ children }: { children: ReactNode }) => (
    <div data-testid="tooltip-content">{children}</div>
  ),
}));

vi.mock("@repo/design-system/components/ui/dropdown-menu", async () => {
  const actual = await vi.importActual<
    typeof import("@repo/design-system/components/ui/dropdown-menu")
  >("@repo/design-system/components/ui/dropdown-menu");
  return {
    ...actual,
    DropdownMenu: ({ children }: { children: ReactNode }) => <>{children}</>,
    DropdownMenuTrigger: ({ children }: { children: ReactNode }) => (
      <>{children}</>
    ),
    DropdownMenuContent: ({ children }: { children: ReactNode }) => (
      <div data-testid="status-menu">{children}</div>
    ),
    DropdownMenuItem: ({
      children,
      onSelect,
    }: {
      children: ReactNode;
      onSelect?: () => void;
    }) => (
      <button data-testid="status-option" onClick={onSelect} type="button">
        {children}
      </button>
    ),
  };
});

import type { ArtifactStatus } from "@repo/api/src/types/document";
import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import { DocumentRow } from "@repo/app/documents/components/table/document-row";
import type { RowEditHandlers } from "@repo/app/documents/components/table/row-edit-context";
import {
  artifactStatusFullLabel,
  artifactStatusLabel,
} from "@repo/app/shared/components/artifact-status/artifact-status-presentation";
import { documentStatusFacet } from "@repo/app/shared/lib/artifact-status-adapter";
import { makeArtifact } from "@repo/app/shared/test-fixtures/documents";

function renderRow(item: DocumentRowItem, editHandlers?: RowEditHandlers) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <DocumentRow
        editHandlers={editHandlers}
        item={item}
        visibleColumns={[]}
      />
    </QueryClientProvider>
  );
}

function documentRow(status: ArtifactStatus): DocumentRowItem {
  return {
    kind: "document",
    data: makeArtifact({ status, type: DocumentType.Prd }),
  };
}

function featureRow(status: ArtifactStatus): DocumentRowItem {
  return {
    kind: "document",
    data: makeArtifact({
      id: "feat-1",
      slug: "FEAT-1",
      status,
      type: DocumentType.Feature,
    }),
  };
}

function offeredStatuses(): string[] {
  return screen
    .getAllByTestId("status-option")
    .map((node) => node.textContent ?? "");
}

function pickStatus(caption: string): HTMLElement {
  const option = screen
    .getAllByTestId("status-option")
    .find((node) => node.textContent === caption);
  if (!option) {
    throw new Error(`expected the status menu to offer ${caption}`);
  }
  return option;
}

describe("NameCell editable status menu — offered vocabulary", () => {
  it("offers a feature row the full issue vocabulary, TRIAGE included", () => {
    renderRow(featureRow(IssueStatus.Backlog), { onUpdateStatus: vi.fn() });

    const expected = canonicalCaptions(
      DocumentType.Feature,
      ISSUE_STATUS_OPTIONS
    );
    expect([...offeredStatuses()].sort()).toEqual([...expected].sort());
    expect(offeredStatuses()).toContain(
      canonicalCaption(DocumentType.Feature, IssueStatus.Triage)
    );
  });

  it("offers a document row the document vocabulary, without TRIAGE", () => {
    renderRow(documentRow(DocumentStatus.Draft), { onUpdateStatus: vi.fn() });

    const expected = canonicalCaptions(
      DocumentType.Prd,
      DOCUMENT_STATUS_OPTIONS
    );
    expect([...offeredStatuses()].sort()).toEqual([...expected].sort());
    expect(offeredStatuses()).not.toContain(
      canonicalCaption(DocumentType.Feature, IssueStatus.Triage)
    );
  });

  it("lets an agent-triaged feature row move out of TRIAGE", () => {
    const onUpdateStatus = vi.fn();
    renderRow(featureRow(IssueStatus.Triage), { onUpdateStatus });

    expect(
      screen.getByRole("button", {
        name: artifactStatusFullLabel(
          documentStatusFacet(DocumentType.Feature, IssueStatus.Triage)
        ),
      })
    ).toBeInTheDocument();

    fireEvent.click(
      pickStatus(canonicalCaption(DocumentType.Feature, IssueStatus.Done))
    );

    expect(onUpdateStatus).toHaveBeenCalledWith(
      "feat-1",
      IssueStatus.Done,
      ArtifactStatusEditSurface.InlineCell
    );
  });

  it("reports the picked status, not the current one, on a document row", () => {
    const onUpdateStatus = vi.fn();
    renderRow(documentRow(DocumentStatus.Draft), { onUpdateStatus });

    fireEvent.click(
      pickStatus(canonicalCaption(DocumentType.Prd, DocumentStatus.Approved))
    );

    expect(onUpdateStatus).toHaveBeenCalledWith(
      "artifact-1",
      DocumentStatus.Approved,
      ArtifactStatusEditSurface.InlineCell
    );
  });

  it("renders no status menu on a row with no update handler", () => {
    renderRow(featureRow(IssueStatus.Backlog));

    expect(screen.queryByTestId("status-menu")).not.toBeInTheDocument();
  });
});

function canonicalCaption(type: DocumentType, status: ArtifactStatus): string {
  return artifactStatusLabel(documentStatusFacet(type, status));
}

function canonicalCaptions(
  type: DocumentType,
  statuses: readonly ArtifactStatus[]
): string[] {
  return statuses.map((status) => canonicalCaption(type, status));
}
