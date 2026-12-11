import { BranchStatus } from "@repo/api/src/types/branch";
import { DocumentStatus, IssueStatus } from "@repo/api/src/types/document";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { describe, expect, it } from "vitest";
import { genericArtifactIsCompleted } from "../generic-artifact-completion";
import {
  GenericArtifactKind,
  GenericArtifactStatus,
} from "../generic-artifact-status";

function completed(kind: GenericArtifactKind, statusRaw: string) {
  return genericArtifactIsCompleted({
    kind,
    status: GenericArtifactStatus.Todo,
    statusRaw,
  });
}

describe("genericArtifactIsCompleted (ISS-13096)", () => {
  it("hides an issue on its terminal statuses only", () => {
    expect(completed(GenericArtifactKind.Issue, IssueStatus.Done)).toBe(true);
    expect(completed(GenericArtifactKind.Issue, IssueStatus.Canceled)).toBe(
      true
    );
    expect(completed(GenericArtifactKind.Issue, IssueStatus.InProgress)).toBe(
      false
    );
  });

  it("keeps an approved document visible and hides an executed one", () => {
    expect(
      completed(GenericArtifactKind.Document, DocumentStatus.Approved)
    ).toBe(false);
    expect(
      completed(GenericArtifactKind.Document, DocumentStatus.Executed)
    ).toBe(true);
  });

  it("matches branch and session statuses case-insensitively, as the board does", () => {
    expect(completed(GenericArtifactKind.Branch, BranchStatus.Merged)).toBe(
      true
    );
    expect(completed(GenericArtifactKind.Branch, BranchStatus.Open)).toBe(
      false
    );
    expect(
      completed(
        GenericArtifactKind.Session,
        SESSION_STATUS.INACTIVE.toUpperCase()
      )
    ).toBe(true);
    expect(completed(GenericArtifactKind.Session, SESSION_STATUS.ACTIVE)).toBe(
      false
    );
  });

  it("never hides a deployment", () => {
    expect(completed(GenericArtifactKind.Deployment, "success")).toBe(false);
  });
});
