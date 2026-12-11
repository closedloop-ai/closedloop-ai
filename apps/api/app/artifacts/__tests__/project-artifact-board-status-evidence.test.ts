import { IssueStatus } from "@repo/api/src/types/document";
import { describe, expect, it } from "vitest";
import { BoardStatusEvidence } from "../project-artifact-board-roots";
import { resolveBoardStatusEvidence } from "../project-artifact-board-status-evidence";

describe("ISS-12929 724-F5 board status evidence", () => {
  it("matches the projected status when a status filter is set", () => {
    expect(resolveBoardStatusEvidence({ statuses: [IssueStatus.Todo] })).toBe(
      BoardStatusEvidence.Projected
    );
  });

  it("reads the stored status when no status filter is set", () => {
    expect(resolveBoardStatusEvidence({ search: "x" })).toBe(
      BoardStatusEvidence.Stored
    );
    expect(resolveBoardStatusEvidence(undefined)).toBe(
      BoardStatusEvidence.Stored
    );
  });
});
