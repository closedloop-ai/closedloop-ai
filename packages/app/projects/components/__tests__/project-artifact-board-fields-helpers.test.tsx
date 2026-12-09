import { ArtifactType } from "@repo/api/src/types/artifact";
import { DocumentType, IssueStatus } from "@repo/api/src/types/document";
import { DocumentStatusMutationOperation } from "@repo/api/src/types/document-status-mutation";
import type { ProjectTreeDetailsResponse } from "@repo/api/src/types/project-tree";
import { GroupByMode } from "@repo/app/documents/lib/group-by";
import {
  findProjectBoardArtifact,
  projectBoardCanMove,
  projectBoardCanMoveToLane,
  projectBoardRoute,
  projectBoardTypeIcon,
} from "@repo/app/projects/components/project-artifact-board-fields";
import { DOCUMENT_TYPE_ICONS } from "@repo/app/projects/lib/project-constants";
import { GenericArtifactKind } from "@repo/app/shared/components/generic-artifact-surface/generic-artifact-status";
import { ArtifactTypeIcons } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-icons";
import { GitBranchIcon, TerminalIcon } from "lucide-react";
import { describe, expect, it } from "vitest";
import {
  artifact,
  child,
  item,
  treeOf,
} from "./support/project-artifact-board-fields-fixtures";

describe("projectBoardCanMove", () => {
  it("lets a lane move proceed when the board is not grouped", () => {
    expect(
      projectBoardCanMove("missing", GroupByMode.None, treeOf([artifact({})]))
    ).toBe(true);
  });

  it("allows a priority lane move for a branch, which owns priority", () => {
    const branch = artifact({
      id: "b",
      subtype: null,
      type: ArtifactType.Branch,
    });
    expect(
      projectBoardCanMove("b", GroupByMode.Priority, treeOf([branch]))
    ).toBe(true);
  });

  it("refuses an owner lane move for a branch, which has no owner", () => {
    const branch = artifact({
      id: "b",
      subtype: null,
      type: ArtifactType.Branch,
    });
    expect(
      projectBoardCanMove("b", GroupByMode.Assignee, treeOf([branch]))
    ).toBe(false);
  });

  it("refuses a non-status lane move for an unknown artifact", () => {
    expect(
      projectBoardCanMove(
        "missing",
        GroupByMode.Priority,
        treeOf([artifact({})])
      )
    ).toBe(false);
  });

  it("allows a status lane move for an editable document", () => {
    expect(
      projectBoardCanMove(
        "artifact-1",
        GroupByMode.Status,
        treeOf([artifact({})])
      )
    ).toBe(true);
  });

  it("refuses a status lane move for a non-document artifact", () => {
    const session = artifact({
      id: "s",
      subtype: null,
      type: ArtifactType.Session,
    });
    expect(
      projectBoardCanMove("s", GroupByMode.Status, treeOf([session]))
    ).toBe(false);
  });

  it("refuses a status lane move for a document without a subtype", () => {
    expect(
      projectBoardCanMove(
        "artifact-1",
        GroupByMode.Status,
        treeOf([artifact({ subtype: null })])
      )
    ).toBe(false);
  });

  it("refuses a status lane move for an unknown artifact", () => {
    expect(
      projectBoardCanMove("missing", GroupByMode.Status, treeOf([artifact({})]))
    ).toBe(false);
  });

  it("refuses a status lane move when the stored status is off-vocabulary", () => {
    expect(
      projectBoardCanMove(
        "artifact-1",
        GroupByMode.Status,
        treeOf([artifact({ status: "NOT_A_STATUS" })])
      )
    ).toBe(false);
  });
});

describe("projectBoardCanMoveToLane", () => {
  const restricted = artifact({
    statusMutation: {
      allowedStatuses: [IssueStatus.Done],
      expectedStatusByIdField: "expectedStatusById",
      expectedStatusField: "expectedStatus",
    },
  });

  it("accepts a lane that is one of the allowed targets", () => {
    expect(
      projectBoardCanMoveToLane(
        "artifact-1",
        IssueStatus.Done,
        GroupByMode.Status,
        treeOf([restricted])
      )
    ).toBe(true);
  });

  it("rejects a lane outside the allowed targets", () => {
    expect(
      projectBoardCanMoveToLane(
        "artifact-1",
        IssueStatus.Backlog,
        GroupByMode.Status,
        treeOf([restricted])
      )
    ).toBe(false);
  });

  it("rejects every lane when status writes are not permitted", () => {
    const denied = artifact({
      statusMutation: {
        allowedStatuses: [IssueStatus.Done],
        expectedStatusByIdField: "expectedStatusById",
        expectedStatusField: "expectedStatus",
        permissions: {
          [DocumentStatusMutationOperation.Bulk]: true,
          [DocumentStatusMutationOperation.Single]: false,
        },
      },
    });
    expect(
      projectBoardCanMoveToLane(
        "artifact-1",
        IssueStatus.Done,
        GroupByMode.Status,
        treeOf([denied])
      )
    ).toBe(false);
  });

  it("rejects a status lane for a non-document artifact", () => {
    const branch = artifact({
      id: "b",
      subtype: null,
      type: ArtifactType.Branch,
    });
    expect(
      projectBoardCanMoveToLane(
        "b",
        IssueStatus.Done,
        GroupByMode.Status,
        treeOf([branch])
      )
    ).toBe(false);
  });

  it("rejects a status lane for a document without a subtype", () => {
    expect(
      projectBoardCanMoveToLane(
        "artifact-1",
        IssueStatus.Done,
        GroupByMode.Status,
        treeOf([artifact({ subtype: null })])
      )
    ).toBe(false);
  });

  it("defers to the group-field authority when grouped by something else", () => {
    const branch = artifact({
      id: "b",
      subtype: null,
      type: ArtifactType.Branch,
    });
    const tree = treeOf([branch]);
    expect(
      projectBoardCanMoveToLane("b", "any-lane", GroupByMode.Priority, tree)
    ).toBe(true);
    expect(
      projectBoardCanMoveToLane("b", "any-lane", GroupByMode.Assignee, tree)
    ).toBe(false);
  });
});

describe("projectBoardTypeIcon", () => {
  it("uses the document type icon for a document", () => {
    const icon = projectBoardTypeIcon(
      item("artifact-1"),
      treeOf([artifact({})])
    );

    expect(icon.type).toBe(DOCUMENT_TYPE_ICONS[DocumentType.Feature]);
    expect(icon.props.className).toBe("size-4");
  });

  it("uses the terminal icon for a session", () => {
    const session = artifact({
      id: "s",
      subtype: null,
      type: ArtifactType.Session,
    });
    expect(projectBoardTypeIcon(item("s"), treeOf([session])).type).toBe(
      TerminalIcon
    );
  });

  it("uses the deployment icon, not the branch icon, for a deployment", () => {
    const deployment = artifact({
      id: "d",
      subtype: null,
      type: ArtifactType.Deployment,
    });
    expect(projectBoardTypeIcon(item("d"), treeOf([deployment])).type).toBe(
      ArtifactTypeIcons[GenericArtifactKind.Deployment]
    );
  });

  it("uses the branch icon for a branch and for an unknown card", () => {
    const branch = artifact({
      id: "b",
      subtype: null,
      type: ArtifactType.Branch,
    });
    const tree = treeOf([branch]);
    expect(projectBoardTypeIcon(item("b"), tree).type).toBe(GitBranchIcon);
    expect(projectBoardTypeIcon(item("missing"), tree).type).toBe(
      GitBranchIcon
    );
  });

  it("falls back to the branch icon for a document without a subtype", () => {
    expect(
      projectBoardTypeIcon(
        item("artifact-1"),
        treeOf([artifact({ subtype: null })])
      ).type
    ).toBe(GitBranchIcon);
  });
});

describe("findProjectBoardArtifact", () => {
  it("finds a root, a child and reports a miss as null", () => {
    const root = artifact({ id: "root" });
    const nested = child({ id: "nested" });
    const tree = treeOf([root], [nested]);

    expect(findProjectBoardArtifact("root", tree)?.id).toBe("root");
    expect(findProjectBoardArtifact("nested", tree)?.id).toBe("nested");
    expect(findProjectBoardArtifact("nope", tree)).toBeNull();
  });

  it("finds a child that sits under a later root", () => {
    const tree: ProjectTreeDetailsResponse = {
      externalParents: [],
      nodes: [
        { children: [], root: artifact({ id: "first" }) },
        {
          children: [child({ id: "late-child" })],
          root: artifact({ id: "second" }),
        },
      ],
    };

    expect(findProjectBoardArtifact("late-child", tree)?.id).toBe("late-child");
  });
});

describe("projectBoardRoute", () => {
  it("sends a branch to the build route", () => {
    expect(
      projectBoardRoute(
        artifact({ id: "b-1", subtype: null, type: ArtifactType.Branch })
      )
    ).toBe("/build/b-1");
  });

  it("sends a session through the project list's navigation", () => {
    expect(
      projectBoardRoute(
        artifact({ id: "s 1", subtype: null, type: ArtifactType.Session })
      )
    ).toBe("/sessions/s%201");
  });

  it("opens a deployment at its external URL, or nowhere without one", () => {
    const deployment = {
      subtype: null,
      type: ArtifactType.Deployment,
    } as const;
    expect(
      projectBoardRoute(
        artifact({
          ...deployment,
          externalUrl: "https://deploy.example.test/1",
        })
      )
    ).toBe("https://deploy.example.test/1");
    expect(projectBoardRoute(artifact({ ...deployment }))).toBeNull();
  });
});
