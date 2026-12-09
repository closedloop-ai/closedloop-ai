import { Priority } from "@repo/api/src/types/common";
import { DocumentStatus } from "@repo/api/src/types/document";
import type { DocumentMetadataBarProps } from "@repo/app/documents/components/document-metadata-bar";
import { restoreTimeZone } from "@repo/app/shared/test-fixtures/tz-utils";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/app/documents/components/attach-files-button", () => ({
  AttachFilesButton: () => null,
}));

vi.mock("@repo/app/documents/components/status-metadata-section", () => ({
  StatusMetadataSection: () => null,
}));

import { IssueStatusStrip } from "../issue-status-strip";

afterEach(() => {
  cleanup();
  restoreTimeZone(ORIGINAL_TIME_ZONE);
});

describe("IssueStatusStrip due date (ISS-15214)", () => {
  it("shows a due date stored at local midnight as its calendar day in Chicago", () => {
    process.env.TZ = "America/Chicago";
    for (const stored of [
      "2026-12-09T23:00:00.000Z",
      "2026-12-10T00:00:00.000Z",
    ]) {
      const { unmount } = render(
        <IssueStatusStrip
          dueDate={new Date(stored)}
          issueId="issue-1"
          metadata={metadata()}
        />
      );
      expect(screen.getByText("Dec 10, 2026")).toBeInTheDocument();
      unmount();
    }
  });
});

const ORIGINAL_TIME_ZONE = process.env.TZ;

function metadata(): DocumentMetadataBarProps["metadata"] {
  return {
    assignee: null,
    handleAssigneeChange: vi.fn(),
    handlePriorityChange: vi.fn(),
    handleStatusChange: vi.fn(),
    priority: Priority.High,
    status: DocumentStatus.InReview,
    teamMembers: [],
  };
}
