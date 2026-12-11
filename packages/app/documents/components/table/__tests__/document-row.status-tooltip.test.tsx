import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  ARTIFACT_STATUS_DETAIL,
  DISPLAYED_ARTIFACT_STATUS,
} from "@repo/api/src/types/artifact-status";
import {
  ARTIFACT_STATUS_DETAIL_LABELS,
  ARTIFACT_STATUS_DISPLAY_LABELS,
} from "@repo/api/src/types/artifact-status-display";
import {
  DocumentStatus,
  DocumentType,
  IssueStatus,
} from "@repo/api/src/types/document";
import { GitHubPRState } from "@repo/api/src/types/github";
import { makeRawArtifact } from "@repo/app/shared/test-fixtures/documents";
import { render } from "@repo/app/shared/test-fixtures/render-with-nav";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { screen } from "@testing-library/react";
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

import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import { DocumentRow } from "@repo/app/documents/components/table/document-row";
import type { RowEditHandlers } from "@repo/app/documents/components/table/row-edit-context";
import { makeArtifact } from "@repo/app/shared/test-fixtures/documents";
import { makeProject } from "@repo/app/shared/test-fixtures/project";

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

function tooltipTexts(): string[] {
  return screen
    .getAllByTestId("tooltip-content")
    .map((node) => node.textContent ?? "");
}

function hasTooltipText(text: string): boolean {
  return screen
    .getAllByTestId("tooltip-content")
    .some((node) => node.textContent?.includes(text));
}

const COMPLETE_CHECK_PATH = 'path[d="M6.5 10.5L9.5 13.5L14 7.5"]';

function hasCompleteCheck(container: HTMLElement): boolean {
  return container.querySelector(COMPLETE_CHECK_PATH) !== null;
}

describe("NameCell status icon tooltip", () => {
  it("shows 'Draft' tooltip for DRAFT status in read-only mode", () => {
    const item: DocumentRowItem = {
      kind: "document",
      data: makeArtifact({ status: DocumentStatus.Draft }),
    };

    renderRow(item);

    expect(
      screen.getByRole("img", { name: "In progress, Drafting" })
    ).toBeInTheDocument();
  });

  it("shows 'In Progress' tooltip for IN_PROGRESS status in read-only mode", () => {
    const item: DocumentRowItem = {
      kind: "document",
      data: makeArtifact({
        type: DocumentType.Feature,
        status: IssueStatus.InProgress,
      }),
    };

    renderRow(item);

    expect(
      screen.getByRole("img", { name: "In progress" })
    ).toBeInTheDocument();
  });

  it("renders tooltip-content element for read-only status icon", () => {
    const item: DocumentRowItem = {
      kind: "document",
      data: makeArtifact({ status: DocumentStatus.Draft }),
    };

    renderRow(item);

    expect(
      screen.getByRole("img", { name: "In progress, Drafting" })
    ).toBeInTheDocument();
  });

  it("shows status tooltip on the editable status dropdown trigger", () => {
    const item: DocumentRowItem = {
      kind: "document",
      data: makeArtifact({ status: DocumentStatus.Draft }),
    };

    renderRow(item, { onUpdateStatus: vi.fn() });

    expect(
      screen.getByRole("button", { name: "In progress, Drafting" })
    ).toBeInTheDocument();
  });

  it("gives the editable status trigger an accessible name from the status icon", () => {
    const item: DocumentRowItem = {
      kind: "document",
      data: makeArtifact({ status: DocumentStatus.Draft }),
    };

    renderRow(item, { onUpdateStatus: vi.fn() });

    expect(
      screen.getByRole("button", { name: "In progress, Drafting" })
    ).toBeInTheDocument();
  });

  it("shows feature status tooltip on the editable status dropdown trigger", () => {
    const item: DocumentRowItem = {
      kind: "document",
      data: makeArtifact({
        type: DocumentType.Feature,
        status: IssueStatus.InProgress,
      }),
    };

    renderRow(item, { onUpdateStatus: vi.fn() });

    expect(
      screen.getByRole("button", { name: "In progress" })
    ).toBeInTheDocument();
  });

  it("shows branch status tooltip and matching accessible name", () => {
    const item: DocumentRowItem = {
      kind: "branch",
      data: makeRawArtifact(ArtifactType.Branch, {
        id: "branch-1",
        name: "Merged branch",
        status: GitHubPRState.Merged,
      }),
    };

    renderRow(item);

    expect(hasTooltipText("Merged")).toBe(true);
    expect(
      screen.getByRole("img", { name: "Done, Merged" })
    ).toBeInTheDocument();
  });

  it("folds a legacy stored `waiting` status to Active", () => {
    const item: DocumentRowItem = {
      kind: "session",
      data: makeRawArtifact(ArtifactType.Session, {
        id: "session-1",
        name: "Waiting session",
        status: "waiting",
      }),
    };

    renderRow(item);

    expect(
      hasTooltipText(
        ARTIFACT_STATUS_DETAIL_LABELS[ARTIFACT_STATUS_DETAIL.SessionRunning]
      )
    ).toBe(true);
    expect(
      screen.getByRole("img", {
        name: `${ARTIFACT_STATUS_DISPLAY_LABELS[DISPLAYED_ARTIFACT_STATUS.InProgress]}, ${ARTIFACT_STATUS_DETAIL_LABELS[ARTIFACT_STATUS_DETAIL.SessionRunning]}`,
      })
    ).toBeInTheDocument();
  });
});

describe("NameCell project completion ring", () => {
  it("names documents and issues, not all artifacts, as the population it summarizes", () => {
    const item: DocumentRowItem = {
      kind: "project",
      data: makeProject({ completionPercentage: 49 }),
    };

    renderRow(item);

    expect(hasTooltipText("49% of documents and issues complete")).toBe(true);
    expect(tooltipTexts().some((text) => text.includes("artifacts"))).toBe(
      false
    );
  });

  it("gives the ring the same accessible name as its tooltip", () => {
    const item: DocumentRowItem = {
      kind: "project",
      data: makeProject({ completionPercentage: 49 }),
    };

    renderRow(item);

    expect(
      screen.getByRole("img", { name: "49% of documents and issues complete" })
    ).toBeInTheDocument();
  });

  it("leaves the mid-range on the value it has always rendered", () => {
    const item: DocumentRowItem = {
      kind: "project",
      data: makeProject({ completionPercentage: 66.6 }),
    };

    renderRow(item);

    expect(hasTooltipText("67% of documents and issues complete")).toBe(true);
  });

  it("does not claim 100% on the row while a document is outstanding (ISS-9922)", () => {
    const { container } = renderRow({
      kind: "project",
      data: makeProject({ completionPercentage: 99.5 }),
    });

    expect(hasCompleteCheck(container)).toBe(false);
    expect(
      screen.getByRole("img", {
        name: "99% of documents and issues complete",
      })
    ).toBeInTheDocument();
    expect(hasTooltipText("99% of documents and issues complete")).toBe(true);
    expect(hasTooltipText("100% of documents and issues complete")).toBe(false);
  });

  it("still claims 100% on the row when the population really is complete", () => {
    const { container } = renderRow({
      kind: "project",
      data: makeProject({ completionPercentage: 100 }),
    });

    expect(hasCompleteCheck(container)).toBe(true);
    expect(
      screen.getByRole("img", {
        name: "100% of documents and issues complete",
      })
    ).toBeInTheDocument();
    expect(hasTooltipText("100% of documents and issues complete")).toBe(true);
  });

  it("states a sub-1% fraction as 0% rather than inventing a 1%", () => {
    renderRow({
      kind: "project",
      data: makeProject({ completionPercentage: 0.4 }),
    });

    expect(
      screen.getByRole("img", { name: "0% of documents and issues complete" })
    ).toBeInTheDocument();
    expect(hasTooltipText("0% of documents and issues complete")).toBe(true);
    expect(hasTooltipText("1% of documents and issues complete")).toBe(false);
  });

  it("still says 0% on the row when nothing has started", () => {
    renderRow({
      kind: "project",
      data: makeProject({ completionPercentage: 0 }),
    });

    expect(
      screen.getByRole("img", { name: "0% of documents and issues complete" })
    ).toBeInTheDocument();
    expect(hasTooltipText("0% of documents and issues complete")).toBe(true);
  });
});
