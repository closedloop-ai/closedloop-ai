import { ArtifactBulkKind } from "@repo/api/src/types/artifact-bulk-action";
import { describe, expect, it, vi } from "vitest";
import {
  BULK_NEST_ACTION_LABEL,
  BULK_REORDER_ACTION_LABEL,
  BULK_STATUS_ACTION_LABEL,
  bulkFieldPartialMessage,
  bulkFieldUpdatedMessage,
  bulkGroupPairLabel,
} from "./bulk-selection-copy";
import {
  approvedMixedBulkActionCopy,
  mixedBulkActionCopy,
} from "./mixed-action-confirmation";

const PROJECT = { id: "project-1", kind: ArtifactBulkKind.Document };

describe("ISS-14150 mixed-drop copy", () => {
  it("names the reorder and nest drops 'Reorder' and 'Nest'", () => {
    expect(BULK_REORDER_ACTION_LABEL).toBe("Reorder");
    expect(BULK_NEST_ACTION_LABEL).toBe("Nest");
  });

  it("names a two-field drop's action by both fields, outer first, as Daveth's example reads", () => {
    expect(bulkGroupPairLabel(BULK_STATUS_ACTION_LABEL, "Priority")).toBe(
      "Change Status, Priority"
    );
  });

  it("joins the outer then the subgroup value with a comma in the field sentences", () => {
    const label = bulkGroupPairLabel("In Progress", "High");
    expect(bulkFieldUpdatedMessage(3, label)).toBe(
      "Updated 3 items to In Progress, High"
    );
    expect(bulkFieldPartialMessage(2, 1, label)).toBe(
      "Updated 2 of 3 items to In Progress, High. 1 failed."
    );
  });

  it("titles the dialog with the page's noun and keeps 'artifacts' as the default", () => {
    const request = {
      actionLabel: "Change Status",
      applicableRows: [PROJECT, PROJECT],
      execute: vi.fn(),
      inapplicableRows: [PROJECT],
      selectedRows: [PROJECT, PROJECT, PROJECT],
    };
    expect(
      mixedBulkActionCopy({ one: "project", other: "projects" })(request).title
    ).toBe("Change Status isn't available for 1 of 3 selected projects");
    expect(approvedMixedBulkActionCopy(request).title).toBe(
      "Change Status isn't available for 1 of 3 selected artifacts"
    );
  });
});
