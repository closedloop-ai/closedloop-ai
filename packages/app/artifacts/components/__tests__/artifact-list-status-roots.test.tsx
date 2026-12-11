// @vitest-environment jsdom

import { ARTIFACT_STATUS_ROOT } from "@repo/api/src/types/artifact-status";
import {
  ArtifactStatusEditSurface,
  ArtifactStatusReadOnlyReason,
} from "@repo/api/src/types/artifact-status-contract";
import {
  ARTIFACT_STATUS_DISPLAY_LABELS,
  UNKNOWN_ARTIFACT_STATUS_DISPLAY,
} from "@repo/api/src/types/artifact-status-display";
import {
  DOCUMENT_STATUS_MAPPING,
  ISSUE_STATUS_MAPPING,
} from "@repo/api/src/types/artifact-status-mapping";
import {
  DocumentStatus,
  DocumentType,
  IssueStatus,
} from "@repo/api/src/types/document";
import { DocumentStatusMutationOperation } from "@repo/api/src/types/document-status-mutation";
import { artifactListGroupPatch } from "@repo/app/artifacts/components/artifact-list-actions";
import {
  ArtifactListCell,
  ArtifactListStatusMenu,
} from "@repo/app/artifacts/components/artifact-list-cells";
import type { RowEditHandlers } from "@repo/app/documents/components/table/row-edit-context";
import { documentArtifactStatusCapability } from "@repo/app/documents/lib/artifact-status-capability";
import { artifactStatusReadOnlyReasonCopy } from "@repo/app/shared/components/artifact-status/artifact-status-editor";
import { documentStatusFacet } from "@repo/app/shared/lib/artifact-status-adapter";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import {
  DropdownMenu,
  DropdownMenuContent,
} from "@repo/design-system/components/ui/dropdown-menu";
import { TooltipProvider } from "@repo/design-system/components/ui/tooltip";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const DOCUMENT_ROOTS = [
  ARTIFACT_STATUS_ROOT.InProgress,
  ARTIFACT_STATUS_ROOT.InReview,
  ARTIFACT_STATUS_ROOT.Done,
  ARTIFACT_STATUS_ROOT.Canceled,
];
const ALL_ROOTS = Object.values(ARTIFACT_STATUS_ROOT);

const handlers: RowEditHandlers = { onUpdateStatus: vi.fn() };

describe("document status roots on the board (H1)", () => {
  it("files every document status under one of the four document roots", () => {
    expect(
      new Set(Object.values(DOCUMENT_STATUS_MAPPING).map((row) => row.root))
    ).toEqual(new Set(DOCUMENT_ROOTS));
  });

  it("has no Executed lane: Executed is a Done detail", () => {
    expect(DOCUMENT_STATUS_MAPPING[DocumentStatus.Executed].root).toBe(
      ARTIFACT_STATUS_ROOT.Done
    );
    expect(ALL_ROOTS.map(String)).not.toContain(DocumentStatus.Executed);
  });

  it("keeps Issues' To do and files Blocked under In progress", () => {
    expect(ISSUE_STATUS_MAPPING[IssueStatus.Todo].root).toBe(
      ARTIFACT_STATUS_ROOT.Todo
    );
    expect(ISSUE_STATUS_MAPPING[IssueStatus.Blocked].root).toBe(
      ARTIFACT_STATUS_ROOT.InProgress
    );
  });

  it.each([
    ["a document", DocumentType.Doc, DocumentStatus.Draft],
    ["an Issue", DocumentType.Feature, IssueStatus.Backlog],
  ] as const)(
    "drops %s on a root lane as a valid status of that root, with no sub-status to pick",
    (_name, type, status) => {
      const document = createMockDocument({ type, status });
      for (const root of ALL_ROOTS) {
        const patch = artifactListGroupPatch(
          document,
          "status",
          root,
          handlers
        );
        if (patch === null) {
          continue;
        }
        const target = patch.status ?? document.status;
        expect(documentStatusFacet(type, target).normalized.root).toBe(root);
      }
    }
  );

  it("refuses dropping a document on a root its type has no status for", () => {
    const document = createMockDocument({
      type: DocumentType.Doc,
      status: DocumentStatus.Draft,
    });
    expect(
      artifactListGroupPatch(
        document,
        "status",
        ARTIFACT_STATUS_ROOT.Todo,
        handlers
      )
    ).toBeNull();
  });

  it.each([
    ["an Issue", DocumentType.Feature, IssueStatus.Backlog, IssueStatus],
    ["a document", DocumentType.Doc, DocumentStatus.Draft, DocumentStatus],
  ] as const)(
    "offers %s only its own type's statuses in the Move to menu",
    (_name, type, status, vocabulary) => {
      const document = createMockDocument({ type, status });
      const capability = documentArtifactStatusCapability({
        documentType: type,
        operation: DocumentStatusMutationOperation.Single,
        rawStatus: status,
        statusMutation: document.statusMutation,
      });
      if (!capability.editable) {
        throw new Error("expected an editable status");
      }
      const { allowedTargets } = capability;
      const own = new Set<string>(Object.values(vocabulary));
      expect(allowedTargets.length).toBeGreaterThan(0);
      expect(allowedTargets.filter((target) => !own.has(target))).toEqual([]);

      renderMenu(document);
      expect(screen.getAllByRole("menuitem")).toHaveLength(
        allowedTargets.length
      );
    }
  );
});

const OFF_VOCABULARY_STATUS = "AWAITING_PRODUCT_COUNCIL";

describe("an unrecognized raw status in the Status cell and menu (ISS-11199)", () => {
  const parsedFallback = createMockDocument({
    type: DocumentType.Feature,
    status: IssueStatus.Backlog,
  });

  it("shows the canonical Unknown and refuses edits in the Status cell", () => {
    render(
      <TooltipProvider>
        <ArtifactListCell
          columnId="status"
          document={{ ...parsedFallback, rawStatus: OFF_VOCABULARY_STATUS }}
          editHandlers={handlers}
        />
      </TooltipProvider>
    );
    expect(
      screen.getByRole("button", {
        name: UNKNOWN_ARTIFACT_STATUS_DISPLAY.accessibleName,
      })
    ).toBeInTheDocument();
    expect(
      screen.queryByText(UNKNOWN_ARTIFACT_STATUS_DISPLAY.label)
    ).not.toBeNull();
    expect(
      screen.getByRole("button", {
        name: UNKNOWN_ARTIFACT_STATUS_DISPLAY.accessibleName,
      })
    ).not.toHaveAttribute("aria-haspopup");
  });

  it("keeps a recognized raw status editable in the Status cell", () => {
    render(
      <TooltipProvider>
        <ArtifactListCell
          columnId="status"
          document={{ ...parsedFallback, rawStatus: IssueStatus.InProgress }}
          editHandlers={handlers}
        />
      </TooltipProvider>
    );
    expect(
      screen.queryByText(UNKNOWN_ARTIFACT_STATUS_DISPLAY.label)
    ).toBeNull();
    expect(
      screen.queryByRole("button", {
        name: UNKNOWN_ARTIFACT_STATUS_DISPLAY.accessibleName,
      })
    ).toBeNull();
    expect(
      screen.getByRole("button", {
        name: ARTIFACT_STATUS_DISPLAY_LABELS[ARTIFACT_STATUS_ROOT.InProgress],
      })
    ).toHaveAttribute("aria-haspopup", "menu");
  });

  it("offers no targets in the Move to menu and states why", () => {
    renderMenu({ ...parsedFallback, rawStatus: OFF_VOCABULARY_STATUS });
    const items = screen.getAllByRole("menuitem");
    expect(items).toHaveLength(1);
    expect(items[0]).toHaveTextContent(
      artifactStatusReadOnlyReasonCopy(
        ArtifactStatusReadOnlyReason.UnrecognizedStatus
      )
    );
    expect(items[0]).toHaveAttribute("aria-disabled", "true");
  });

  it("still offers the type's statuses in the Move to menu for a recognized raw status", () => {
    renderMenu({ ...parsedFallback, rawStatus: IssueStatus.InProgress });
    expect(screen.getAllByRole("menuitem").length).toBeGreaterThan(1);
  });

  it("falls back to status when a row carries no rawStatus", () => {
    renderMenu(parsedFallback);
    expect(screen.getAllByRole("menuitem").length).toBeGreaterThan(1);
  });
});

function renderMenu(
  document: Parameters<typeof ArtifactListStatusMenu>[0]["document"]
) {
  return render(
    <DropdownMenu open>
      <DropdownMenuContent>
        <ArtifactListStatusMenu
          document={document}
          editHandlers={handlers}
          surface={ArtifactStatusEditSurface.Board}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
