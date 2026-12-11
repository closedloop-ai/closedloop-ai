import { ArtifactType } from "@repo/api/src/types/artifact";
import { ARTIFACT_STATUS_ROOT } from "@repo/api/src/types/artifact-status";
import { Priority } from "@repo/api/src/types/common";
import { DocumentStatus, IssueStatus } from "@repo/api/src/types/document";
import { describe, expect, it } from "vitest";
import { GenericArtifactKind } from "../../../shared/components/generic-artifact-surface/generic-artifact-status";
import { ARTIFACT_GROUP_NO_VALUE } from "../../../shared/components/generic-artifact-surface/preview/components/artifact-list-grouping";
import { genericArtifacts } from "../../../shared/components/generic-artifact-surface/preview/fixtures";
import {
  hierarchyTargetGroupUpdates,
  type ProjectArtifactGroupController,
  projectGroupAuthority,
  projectGroupUpdates,
} from "../project-artifact-group-updates";

function row(
  kind: (typeof GenericArtifactKind)[keyof typeof GenericArtifactKind]
) {
  const source = genericArtifacts[0];
  if (!source) {
    throw new Error("Missing canonical artifact fixture");
  }
  return {
    ...source,
    kind,
    ownerId: "owner",
    owner: "Ada",
    tags: ["Delivery"],
    tagIds: ["tag-id"],
  };
}
describe("project group write authority", () => {
  it("refuses source-derived Branch ownership while keeping Session ownership writable", () => {
    const branch = row(GenericArtifactKind.Branch);
    const session = row(GenericArtifactKind.Session);
    expect(
      projectGroupUpdates(branch, [["owner", "owner"]], [branch])
    ).toBeNull();
    expect(projectGroupAuthority(ArtifactType.Branch, "owner")).toBe(false);
    expect(
      projectGroupUpdates(session, [["owner", "owner"]], [session])
    ).toEqual({ assigneeId: "owner" });
  });
  it("never clears a value for an unknown group identity", () => {
    const issue = row(GenericArtifactKind.Issue);
    expect(
      projectGroupUpdates(issue, [["tags", "Unknown"]], [issue])
    ).toBeNull();
    expect(
      projectGroupUpdates(issue, [["priority", "invalid"]], [issue])
    ).toBeNull();
    expect(
      projectGroupUpdates(issue, [["owner", "missing"]], [issue])
    ).toBeNull();
    expect(
      projectGroupUpdates(issue, [["tags", ARTIFACT_GROUP_NO_VALUE]], [issue])
    ).toEqual({ tagIds: [] });
  });
  it("maps supported priority and tag groups to canonical API values", () => {
    const issue = row(GenericArtifactKind.Issue);
    expect(
      projectGroupUpdates(
        issue,
        [
          ["priority", Priority.High],
          ["tags", "Delivery"],
        ],
        [issue]
      )
    ).toEqual({ priority: Priority.High, tagIds: ["tag-id"] });
    expect(projectGroupAuthority(ArtifactType.Deployment, "priority")).toBe(
      false
    );
  });
});

const UNRECOGNIZED_STORED_STATUS = "NOT_A_STATUS";

describe("project status-group drop of an unrecognized-status row (ISS-13508)", () => {
  it.each([
    [GenericArtifactKind.Issue, ARTIFACT_STATUS_ROOT.Done],
    [GenericArtifactKind.Document, ARTIFACT_STATUS_ROOT.InReview],
  ])(
    "refuses a status move for a %s whose current status is unrecognized",
    (kind, root) => {
      const unrecognized = {
        ...row(kind),
        statusRaw: UNRECOGNIZED_STORED_STATUS,
      };
      expect(
        projectGroupUpdates(unrecognized, [["status", root]], [unrecognized])
      ).toBeNull();
    }
  );

  it("moves an Issue and a Document whose current status is recognized", () => {
    const issue = {
      ...row(GenericArtifactKind.Issue),
      statusRaw: IssueStatus.Todo,
    };
    const doc = {
      ...row(GenericArtifactKind.Document),
      statusRaw: DocumentStatus.Draft,
    };
    expect(
      projectGroupUpdates(
        issue,
        [["status", ARTIFACT_STATUS_ROOT.Done]],
        [issue]
      )
    ).toEqual({ status: IssueStatus.Done });
    expect(
      projectGroupUpdates(
        doc,
        [["status", ARTIFACT_STATUS_ROOT.InReview]],
        [doc]
      )
    ).toEqual({ status: DocumentStatus.InReview });
  });

  it("still lets an unrecognized-status row change a non-status group", () => {
    const unrecognized = {
      ...row(GenericArtifactKind.Issue),
      statusRaw: UNRECOGNIZED_STORED_STATUS,
    };
    expect(
      projectGroupUpdates(
        unrecognized,
        [["priority", Priority.High]],
        [unrecognized]
      )
    ).toEqual({ priority: Priority.High });
  });

  it("keeps the status default for a row that is still to be created (kind only)", () => {
    expect(
      projectGroupUpdates(
        { kind: GenericArtifactKind.Issue },
        [["status", ARTIFACT_STATUS_ROOT.InProgress]],
        []
      )
    ).toEqual({ status: IssueStatus.InProgress });
  });

  it("refuses the hierarchy-drop status move for an unrecognized source and keeps it for a recognized one", () => {
    const unrecognized = {
      ...row(GenericArtifactKind.Issue),
      id: "unrecognized",
      statusRaw: UNRECOGNIZED_STORED_STATUS,
    };
    const recognized = {
      ...row(GenericArtifactKind.Issue),
      id: "recognized",
      statusRaw: IssueStatus.Todo,
    };
    const target = { ...row(GenericArtifactKind.Issue), id: "target" };
    const rows = [unrecognized, recognized, target];
    const controller: ProjectArtifactGroupController = {
      groupBy: "status",
      secondaryGroupBy: "none",
      groupedArtifacts: [
        {
          key: ARTIFACT_STATUS_ROOT.Todo,
          label: ARTIFACT_STATUS_ROOT.Todo,
          items: [unrecognized, recognized],
        },
        {
          key: ARTIFACT_STATUS_ROOT.Done,
          label: ARTIFACT_STATUS_ROOT.Done,
          items: [target],
        },
      ],
    };

    expect(
      hierarchyTargetGroupUpdates("unrecognized", "target", controller, rows)
    ).toBeNull();
    expect(
      hierarchyTargetGroupUpdates("recognized", "target", controller, rows)
    ).toEqual({ status: IssueStatus.Done });
  });
});

describe("project status-group drop of a mixed selection (ISS-13508)", () => {
  const recognized = {
    ...row(GenericArtifactKind.Issue),
    id: "recognized",
    statusRaw: IssueStatus.Todo,
  };
  const otherRecognized = {
    ...row(GenericArtifactKind.Issue),
    id: "other-recognized",
    statusRaw: IssueStatus.Backlog,
  };
  const unrecognized = {
    ...row(GenericArtifactKind.Issue),
    id: "unrecognized",
    statusRaw: UNRECOGNIZED_STORED_STATUS,
  };

  it("refuses a status move when any other selected row has an unrecognized status", () => {
    expect(
      projectGroupUpdates(
        recognized,
        [["status", ARTIFACT_STATUS_ROOT.Done]],
        [recognized, unrecognized],
        [recognized.id, unrecognized.id]
      )
    ).toBeNull();
  });

  it("moves an all-recognized selection into a status group", () => {
    expect(
      projectGroupUpdates(
        recognized,
        [["status", ARTIFACT_STATUS_ROOT.Done]],
        [recognized, otherRecognized],
        [recognized.id, otherRecognized.id]
      )
    ).toEqual({ status: IssueStatus.Done });
  });

  it("still moves a mixed selection into a group that changes no status", () => {
    expect(
      projectGroupUpdates(
        recognized,
        [["priority", Priority.High]],
        [recognized, unrecognized],
        [recognized.id, unrecognized.id]
      )
    ).toEqual({ priority: Priority.High });
  });

  describe("hierarchy drop", () => {
    const target = { ...row(GenericArtifactKind.Issue), id: "target" };
    const rows = [recognized, otherRecognized, unrecognized, target];
    const controller: ProjectArtifactGroupController = {
      groupBy: "status",
      secondaryGroupBy: "none",
      groupedArtifacts: [
        {
          key: ARTIFACT_STATUS_ROOT.Todo,
          label: ARTIFACT_STATUS_ROOT.Todo,
          items: [recognized, otherRecognized, unrecognized],
        },
        {
          key: ARTIFACT_STATUS_ROOT.Done,
          label: ARTIFACT_STATUS_ROOT.Done,
          items: [target],
        },
      ],
    };

    it("refuses when a selected source id has an unrecognized status", () => {
      expect(
        hierarchyTargetGroupUpdates("recognized", "target", controller, rows, [
          recognized.id,
          unrecognized.id,
        ])
      ).toBeNull();
    });

    it("allows an all-recognized selection of sources", () => {
      expect(
        hierarchyTargetGroupUpdates("recognized", "target", controller, rows, [
          recognized.id,
          otherRecognized.id,
        ])
      ).toEqual({ status: IssueStatus.Done });
    });
  });
});
