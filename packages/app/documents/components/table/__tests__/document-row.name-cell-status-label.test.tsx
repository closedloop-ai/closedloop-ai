import {
  DOCUMENT_STATUS_OPTIONS,
  DocumentStatus,
  DocumentType,
  ISSUE_STATUS_OPTIONS,
  IssueStatus,
} from "@repo/api/src/types/document";
import { render } from "@repo/app/shared/test-fixtures/render-with-nav";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { screen, within } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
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

import type { ArtifactStatus } from "@repo/api/src/types/document";
// biome-ignore lint/performance/noNamespaceImport: the module's public surface is itself the contract under test (see the "name-cell module surface" cases), and only the namespace object exposes it.
import * as nameCellModule from "@repo/app/documents/components/table/cells/name-cell";
import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import { DocumentRow } from "@repo/app/documents/components/table/document-row";
import type { RowEditHandlers } from "@repo/app/documents/components/table/row-edit-context";
import { ARTIFACT_STATUS_LABELS } from "@repo/app/projects/lib/project-constants";
import { makeArtifact } from "@repo/app/shared/test-fixtures/documents";

const DOCUMENT_ROW_STATUS_CAPTION: Record<DocumentStatus, string> = {
  [DocumentStatus.Draft]: "In progress, Drafting",
  [DocumentStatus.InReview]: "In review",
  [DocumentStatus.ChangesRequested]: "In review, Changes requested",
  [DocumentStatus.Approved]: "Done, Approved",
  [DocumentStatus.Executed]: "Done, Executed",
  [DocumentStatus.Obsolete]: "Canceled, Superseded",
};
const ISSUE_ROW_STATUS_CAPTION: Record<IssueStatus, string> = {
  [IssueStatus.Triage]: "Todo, Triage",
  [IssueStatus.Backlog]: "Todo, Backlog",
  [IssueStatus.Todo]: "Todo",
  [IssueStatus.InProgress]: "In progress",
  [IssueStatus.InReview]: "In review",
  [IssueStatus.Blocked]: "In progress, Blocked",
  [IssueStatus.Done]: "Done",
  [IssueStatus.Canceled]: "Canceled",
};

const DOCUMENT_STATUS_CASES: [DocumentStatus, string][] =
  DOCUMENT_STATUS_OPTIONS.map((status): [DocumentStatus, string] => [
    status,
    DOCUMENT_ROW_STATUS_CAPTION[status],
  ]);

const ISSUE_STATUS_CASES: [IssueStatus, string][] = ISSUE_STATUS_OPTIONS.map(
  (status): [IssueStatus, string] => [status, ISSUE_ROW_STATUS_CAPTION[status]]
);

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

function _captions(): string[] {
  return screen
    .getAllByTestId("tooltip-content")
    .map((node) => node.textContent ?? "");
}

function statusIconMarkup(caption: string): string {
  return screen.getByRole("img", { name: caption }).outerHTML;
}

function _primitiveMarkup(icon: ReactElement, caption: string): string {
  const view = render(icon);
  const markup = statusIconMarkup(caption);
  view.unmount();
  return markup;
}

describe("NameCell status icon — read-only rows caption every status", () => {
  it.each(DOCUMENT_STATUS_CASES)(
    "captions a %s document row as '%s'",
    (status, caption) => {
      renderRow(documentRow(status));

      expect(screen.getByRole("img", { name: caption })).toBeInTheDocument();
    }
  );

  it.each(ISSUE_STATUS_CASES)(
    "captions a %s issue row as '%s'",
    (status, caption) => {
      renderRow(featureRow(status));

      expect(screen.getByRole("img", { name: caption })).toBeInTheDocument();
    }
  );

  it("renders no status trigger button without an update handler", () => {
    renderRow(documentRow(DocumentStatus.Draft));

    expect(
      screen.queryByRole("button", {
        name: ARTIFACT_STATUS_LABELS[DocumentStatus.Draft],
      })
    ).not.toBeInTheDocument();
  });
});

describe("NameCell status icon — editable rows caption every status", () => {
  it.each(DOCUMENT_STATUS_CASES)(
    "captions the %s document dropdown trigger as '%s'",
    (status, caption) => {
      renderRow(documentRow(status), { onUpdateStatus: vi.fn() });

      const trigger = screen.getByRole("button", { name: caption });
      expect(trigger).toHaveAccessibleName(caption);
      expect(within(trigger).queryByRole("img")).not.toBeInTheDocument();
    }
  );

  it.each(ISSUE_STATUS_CASES)(
    "captions the %s issue dropdown trigger as '%s'",
    (status, caption) => {
      renderRow(featureRow(status), { onUpdateStatus: vi.fn() });

      const trigger = screen.getByRole("button", { name: caption });
      expect(trigger).toHaveAccessibleName(caption);
      expect(within(trigger).queryByRole("img")).not.toBeInTheDocument();
    }
  );
});

describe("name-cell module surface", () => {
  it("exports NameCell and nothing else", () => {
    expect(Object.keys(nameCellModule)).toEqual(["NameCell"]);
  });

  it("keeps TypeIcon internal", () => {
    expect(nameCellModule).not.toHaveProperty("TypeIcon");
  });
});
