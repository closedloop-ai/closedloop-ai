import { Priority } from "@repo/api/src/types/common";
import { DocumentStatus, DocumentType } from "@repo/api/src/types/document";
import { DOCUMENT_TYPE_BADGE_LABELS } from "@repo/app/documents/lib/document-type-labels";
import { NO_PRIORITY_LABEL } from "@repo/app/documents/lib/group-by";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test, vi } from "vitest";
import type { DocumentMetadataBarProps } from "../document-metadata-bar";

vi.mock("@repo/app/documents/components/attach-files-button", () => ({
  AttachFilesButton: ({ documentId }: { documentId: string }) => (
    <button type="button">Attach files for {documentId}</button>
  ),
}));

vi.mock("@repo/app/documents/components/status-metadata-section", () => ({
  StatusMetadataSection: ({
    assignee,
    status,
  }: {
    assignee: { name: string } | null;
    status: string;
  }) => (
    <div data-testid="status-metadata">
      {status} / {assignee?.name ?? "Unassigned"}
    </div>
  ),
}));

import { DocumentMetadataBar } from "../document-metadata-bar";

function createMetadata(): DocumentMetadataBarProps["metadata"] {
  return {
    assignee: {
      id: "user-1",
      name: "Ada Lovelace",
      email: "ada@example.com",
    },
    handleAssigneeChange: vi.fn(),
    handlePriorityChange: vi.fn(),
    handleStatusChange: vi.fn(),
    priority: Priority.High,
    status: DocumentStatus.InReview,
    teamMembers: [],
  };
}

describe("DocumentMetadataBar — unset priority (ISS-9665)", () => {
  test("names the unset state in words", () => {
    render(
      <DocumentMetadataBar
        documentId="doc-1"
        documentType={DocumentType.Prd}
        metadata={{ ...createMetadata(), priority: null }}
      />
    );

    expect(screen.getByText(NO_PRIORITY_LABEL)).toBeInTheDocument();
    expect(
      screen.getByRole("combobox", { name: "Set priority" })
    ).toBeInTheDocument();
  });

  test("keeps showing unset until the parent accepts the pick", async () => {
    const metadata = { ...createMetadata(), priority: null };

    render(
      <DocumentMetadataBar
        documentId="doc-1"
        documentType={DocumentType.Prd}
        metadata={metadata}
      />
    );

    await userEvent.click(
      screen.getByRole("combobox", { name: "Set priority" })
    );
    await userEvent.click(
      await screen.findByRole("option", { name: "Urgent" })
    );

    expect(metadata.handlePriorityChange).toHaveBeenCalledWith(Priority.Urgent);
    expect(
      screen.getByRole("combobox", { name: "Set priority" })
    ).toBeInTheDocument();
    expect(screen.getByText(NO_PRIORITY_LABEL)).toBeInTheDocument();
  });

  test("reports a real priority unchanged", () => {
    render(
      <DocumentMetadataBar
        documentId="doc-1"
        documentType={DocumentType.Prd}
        metadata={{ ...createMetadata(), priority: Priority.Urgent }}
      />
    );

    expect(
      screen.getByRole("combobox", { name: "Priority: Urgent" })
    ).toBeInTheDocument();
  });
});

describe("DocumentMetadataBar", () => {
  test("renders shared document metadata controls", () => {
    render(
      <DocumentMetadataBar
        documentId="artifact-1"
        documentType={DocumentType.Prd}
        metadata={createMetadata()}
      />
    );

    expect(
      screen.queryByText(DOCUMENT_TYPE_BADGE_LABELS[DocumentType.Prd])
    ).toBeNull();
    expect(screen.getByTestId("status-metadata")).toHaveTextContent(
      "IN_REVIEW / Ada Lovelace"
    );
    expect(screen.getByText("High")).toBeInTheDocument();
    expect(
      screen.getByRole("combobox", { name: "Priority: High" })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Attach files for artifact-1" })
    ).toBeInTheDocument();
  });
});
