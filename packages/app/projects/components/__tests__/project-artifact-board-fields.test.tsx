import { ArtifactSubtype, ArtifactType } from "@repo/api/src/types/artifact";
import {
  type ArtifactCollaboratorEntry,
  CollaboratorArtifactType,
  DirectCollaboratorSource,
} from "@repo/api/src/types/artifact-collaborators";
import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import { UNKNOWN_ARTIFACT_STATUS_DISPLAY } from "@repo/api/src/types/artifact-status-display";
import { BranchStatus } from "@repo/api/src/types/branch";
import { BranchIdentityAvailability } from "@repo/api/src/types/branch-identity";
import { Priority } from "@repo/api/src/types/common";
import { DocumentStatus, IssueStatus } from "@repo/api/src/types/document";
import { DocumentStatusMutationOperation } from "@repo/api/src/types/document-status-mutation";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { ProjectArtifactBoardField } from "@repo/app/projects/components/project-artifact-board";
import {
  PROJECT_BOARD_METADATA_FIELDS,
  type ProjectBoardFieldContext,
  renderProjectBoardField,
} from "@repo/app/projects/components/project-artifact-board-fields";
import { ARTIFACT_STATUS_LABELS } from "@repo/app/projects/lib/project-constants";
import type { ArtifactBoardItem } from "@repo/app/shared/components/generic-artifact-surface/artifact-board/artifact-board-model";
import {
  ARTIFACT_PRIORITY_SUPPORT,
  ArtifactPrioritySurface,
  ArtifactPriorityVariant,
} from "@repo/app/shared/lib/artifact-priority-ownership";
import {
  formatDateTime,
  formatMonthDay,
} from "@repo/app/shared/lib/date-utils";
import { UNASSIGNED_ASSIGNEE_LABEL } from "@repo/app/shared/lib/user-utils";
import { priorityLabel } from "@repo/design-system/lib/priority-order";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import {
  ASSIGNEE,
  artifact,
  contextOf,
  field,
  item,
  TIMESTAMP,
  treeOf,
} from "./support/project-artifact-board-fields-fixtures";

vi.mock("@repo/app/projects/components/project-artifact-cells", () => ({
  ProjectArtifactCell: (props: {
    artifact: { id: string };
    columnId: string;
    people?: unknown;
    peopleLoading: boolean;
    related?: { total: number };
    relatedLoading: boolean;
  }) => (
    <div
      data-artifact-id={props.artifact.id}
      data-column-id={props.columnId}
      data-has-people={String(props.people !== undefined)}
      data-people-loading={String(props.peopleLoading)}
      data-related-loading={String(props.relatedLoading)}
      data-related-total={String(props.related?.total)}
      data-testid="project-cell"
    />
  ),
}));

vi.mock("@repo/app/documents/components/artifact-field-menus", () => ({
  ArtifactStatusMenu: (props: {
    isFeature: boolean;
    onSelect: (status: string) => void;
    tooltipLabel: string;
    trigger: ReactNode;
  }) => (
    <div
      data-is-feature={String(props.isFeature)}
      data-testid="status-menu"
      data-tooltip-label={props.tooltipLabel}
    >
      {props.trigger}
      <button
        onClick={() => props.onSelect("PICKED_STATUS")}
        title="pick-status"
        type="button"
      />
    </div>
  ),
  ArtifactStatusTooltip: (props: { children: ReactNode; label: string }) => (
    <div data-label={props.label} data-testid="status-tooltip">
      {props.children}
    </div>
  ),
}));

vi.mock(
  "@repo/app/documents/components/artifact-priority/artifact-priority-editor",
  () => ({
    ArtifactPriorityEditor: (props: {
      className?: string;
      onSelect?: (priority: string) => void;
      priority: string | null;
      support: unknown;
      variant: string;
    }) => (
      <button
        data-class-name={String(props.className)}
        data-priority={String(props.priority)}
        data-selectable={String(props.onSelect !== undefined)}
        data-support={JSON.stringify(props.support)}
        data-testid="priority-editor"
        data-variant={props.variant}
        onClick={() => props.onSelect?.("LOW")}
        type="button"
      />
    ),
  })
);

vi.mock("@repo/design-system/components/ui/user-select-popover", () => ({
  UserSelectPopover: (props: {
    onSelect: (user: { id: string } | null) => void;
    trigger: ReactNode;
    users: readonly unknown[];
    value: unknown;
  }) => (
    <div
      data-testid="user-popover"
      data-user-count={String(props.users.length)}
      data-value={JSON.stringify(props.value)}
    >
      {props.trigger}
      <button
        onClick={() => props.onSelect({ id: "picked-user" })}
        title="pick-user"
        type="button"
      />
      <button
        onClick={() => props.onSelect(null)}
        title="clear-user"
        type="button"
      />
    </div>
  ),
}));

function renderField(
  itemId: string,
  fieldId: string,
  context: ProjectBoardFieldContext,
  fieldValues: ArtifactBoardItem["fieldValues"] = {},
  container?: HTMLElement
) {
  return render(
    renderProjectBoardField(item(itemId, fieldValues), field(fieldId), context),
    { container }
  );
}

function mountOuterListener(listener: () => void) {
  const outer = document.createElement("div");
  const inner = document.createElement("div");
  outer.append(inner);
  document.body.append(outer);
  outer.addEventListener("click", listener);
  onTestFinished(() => outer.remove());
  return { inner };
}

describe("PROJECT_BOARD_METADATA_FIELDS", () => {
  it("lists exactly the three fields that share the list's metadata reads", () => {
    expect([...PROJECT_BOARD_METADATA_FIELDS].sort()).toEqual(
      [
        ProjectArtifactBoardField.Collaborators,
        ProjectArtifactBoardField.CurrentVersion,
        ProjectArtifactBoardField.RelatedSessions,
      ].sort()
    );
  });
});

describe("renderProjectBoardField metadata fields", () => {
  it("hands a branch card the branch loading flag, its own people entry and its related sessions", () => {
    const branch = artifact({
      id: "branch-1",
      subtype: null,
      type: ArtifactType.Branch,
    });
    const entry: ArtifactCollaboratorEntry = {
      artifactId: "branch-1",
      artifactType: CollaboratorArtifactType.Document,
      collaborators: {
        availability: BranchIdentityAvailability.Complete,
        people: [],
        sources: {
          [DirectCollaboratorSource.Comments]:
            BranchIdentityAvailability.Complete,
          [DirectCollaboratorSource.Creator]:
            BranchIdentityAvailability.Complete,
          [DirectCollaboratorSource.Interactions]:
            BranchIdentityAvailability.Complete,
        },
      },
    };
    renderField(
      "branch-1",
      ProjectArtifactBoardField.Collaborators,
      contextOf(
        treeOf([branch]),
        {},
        {
          branchLoading: true,
          documentLoading: false,
          people: new Map([["branch-1", entry]]),
          relatedResults: { "branch-1": { items: [], total: 7 } },
        }
      )
    );

    const cell = screen.getByTestId("project-cell");
    expect(cell.dataset.artifactId).toBe("branch-1");
    expect(cell.dataset.columnId).toBe(ProjectArtifactBoardField.Collaborators);
    expect(cell.dataset.hasPeople).toBe("true");
    expect(cell.dataset.peopleLoading).toBe("true");
    expect(cell.dataset.relatedLoading).toBe("false");
    expect(cell.dataset.relatedTotal).toBe("7");
  });

  it("reads the document loading flag, not the branch one, for a document card", () => {
    renderField(
      "artifact-1",
      ProjectArtifactBoardField.Collaborators,
      contextOf(
        treeOf([artifact({})]),
        {},
        { branchLoading: true, documentLoading: false, relatedLoading: true }
      )
    );

    const cell = screen.getByTestId("project-cell");
    expect(cell.dataset.relatedLoading).toBe("true");
    expect(cell.dataset.peopleLoading).toBe("false");
    expect(cell.dataset.hasPeople).toBe("false");
    expect(cell.dataset.relatedTotal).toBe("undefined");
  });

  it("omits the current version field on a card that is not a document", () => {
    const { container } = renderField(
      "session-1",
      ProjectArtifactBoardField.CurrentVersion,
      contextOf(
        treeOf([
          artifact({
            id: "session-1",
            subtype: null,
            type: ArtifactType.Session,
          }),
        ])
      )
    );

    expect(container.innerHTML).toBe("");
  });

  it("renders the current version field for a document card", () => {
    renderField(
      "artifact-1",
      ProjectArtifactBoardField.CurrentVersion,
      contextOf(treeOf([artifact({})]))
    );

    expect(screen.getByTestId("project-cell").dataset.columnId).toBe(
      ProjectArtifactBoardField.CurrentVersion
    );
  });

  it("renders nothing when the card is not in the tree", () => {
    const { container } = renderField(
      "missing",
      ProjectArtifactBoardField.Collaborators,
      contextOf(treeOf([artifact({})]))
    );

    expect(container.innerHTML).toBe("");
  });
});

describe("renderProjectBoardField document fields", () => {
  it("opens the status menu for an editable issue and reports the pick with the board surface", () => {
    const onUpdateStatus = vi.fn();
    renderField(
      "artifact-1",
      ProjectArtifactBoardField.Status,
      contextOf(treeOf([artifact({})]), { onUpdateStatus })
    );

    const menu = screen.getByTestId("status-menu");
    expect(menu.dataset.isFeature).toBe("true");
    expect(menu.dataset.tooltipLabel).toBe(
      ARTIFACT_STATUS_LABELS[IssueStatus.InProgress]
    );
    fireEvent.click(screen.getByTitle("pick-status"));
    expect(onUpdateStatus).toHaveBeenCalledExactlyOnceWith(
      "artifact-1",
      "PICKED_STATUS",
      ArtifactStatusEditSurface.Board
    );
  });

  it("marks the status menu as a non-feature vocabulary for a PRD", () => {
    renderField(
      "artifact-1",
      ProjectArtifactBoardField.Status,
      contextOf(
        treeOf([
          artifact({
            status: DocumentStatus.Draft,
            subtype: ArtifactSubtype.Prd,
          }),
        ]),
        { onUpdateStatus: vi.fn() }
      )
    );

    expect(screen.getByTestId("status-menu").dataset.isFeature).toBe("false");
  });

  it("stops click propagation from the status trigger", () => {
    const onParentClick = vi.fn();
    const outer = mountOuterListener(onParentClick);
    renderField(
      "artifact-1",
      ProjectArtifactBoardField.Status,
      contextOf(treeOf([artifact({})]), { onUpdateStatus: vi.fn() }),
      {},
      outer.inner
    );

    fireEvent.click(
      screen.getByText(ARTIFACT_STATUS_LABELS[IssueStatus.InProgress])
    );
    expect(onParentClick).not.toHaveBeenCalled();
  });

  it("shows a tooltip-only status when no status handler is wired", () => {
    renderField(
      "artifact-1",
      ProjectArtifactBoardField.Status,
      contextOf(treeOf([artifact({})]))
    );

    expect(screen.queryByTestId("status-menu")).toBeNull();
    expect(screen.getByTestId("status-tooltip").dataset.label).toBe(
      ARTIFACT_STATUS_LABELS[IssueStatus.InProgress]
    );
  });

  it("shows a tooltip-only status when the server denies single status writes", () => {
    renderField(
      "artifact-1",
      ProjectArtifactBoardField.Status,
      contextOf(
        treeOf([
          artifact({
            statusMutation: {
              allowedStatuses: [IssueStatus.Done],
              expectedStatusByIdField: "expectedStatusById",
              expectedStatusField: "expectedStatus",
              permissions: {
                [DocumentStatusMutationOperation.Bulk]: true,
                [DocumentStatusMutationOperation.Single]: false,
              },
            },
          }),
        ]),
        { onUpdateStatus: vi.fn() }
      )
    );

    expect(screen.queryByTestId("status-menu")).toBeNull();
    expect(screen.getByTestId("status-tooltip")).toBeTruthy();
  });

  describe.each([
    ["an Issue", ArtifactSubtype.Feature, IssueStatus.Backlog],
    ["a PRD", ArtifactSubtype.Prd, DocumentStatus.Draft],
  ])("status of %s card (ISS-13509)", (_name, subtype, parsedFallback) => {
    it("shows the canonical Unknown label and explanation, read-only, for an unrecognized stored status", () => {
      renderField(
        "artifact-1",
        ProjectArtifactBoardField.Status,
        contextOf(treeOf([artifact({ status: "NOT_A_STATUS", subtype })]), {
          onUpdateStatus: vi.fn(),
        })
      );

      expect(screen.queryByTestId("status-menu")).toBeNull();
      expect(
        screen.getByText(UNKNOWN_ARTIFACT_STATUS_DISPLAY.label)
      ).toBeTruthy();
      expect(
        screen.queryByText(ARTIFACT_STATUS_LABELS[parsedFallback])
      ).toBeNull();
      expect(screen.getByTestId("status-tooltip").dataset.label).toBe(
        UNKNOWN_ARTIFACT_STATUS_DISPLAY.tooltip
      );
    });

    it("shows the normal label and an editable status for a recognized stored status, as the adapter builds it", () => {
      renderField(
        "artifact-1",
        ProjectArtifactBoardField.Status,
        contextOf(treeOf([artifact({ status: parsedFallback, subtype })]), {
          onUpdateStatus: vi.fn(),
        })
      );

      expect(screen.getByTestId("status-menu").dataset.tooltipLabel).toBe(
        ARTIFACT_STATUS_LABELS[parsedFallback]
      );
      expect(
        screen.queryByText(UNKNOWN_ARTIFACT_STATUS_DISPLAY.label)
      ).toBeNull();
    });
  });

  it("passes the document priority and the artifact priority support to the editor", () => {
    renderField(
      "artifact-1",
      ProjectArtifactBoardField.Priority,
      contextOf(treeOf([artifact({})]))
    );

    const editor = screen.getByTestId("priority-editor");
    expect(editor.dataset.priority).toBe(Priority.High);
    expect(editor.dataset.variant).toBe(ArtifactPriorityVariant.Label);
    expect(editor.dataset.support).toBe(
      JSON.stringify(
        ARTIFACT_PRIORITY_SUPPORT[ArtifactPrioritySurface.Artifact]
      )
    );
  });

  it("leaves the priority editor read-only without a priority handler", () => {
    renderField(
      "artifact-1",
      ProjectArtifactBoardField.Priority,
      contextOf(treeOf([artifact({})]))
    );

    expect(screen.getByTestId("priority-editor").dataset.selectable).toBe(
      "false"
    );
  });

  it("forwards a priority pick with the document id", () => {
    const onUpdatePriority = vi.fn();
    renderField(
      "artifact-1",
      ProjectArtifactBoardField.Priority,
      contextOf(treeOf([artifact({})]), { onUpdatePriority })
    );

    const editor = screen.getByTestId("priority-editor");
    expect(editor.dataset.selectable).toBe("true");
    fireEvent.click(editor);
    expect(onUpdatePriority).toHaveBeenCalledExactlyOnceWith(
      "artifact-1",
      "LOW"
    );
  });

  it("keeps a hidden priority editor on an editable card with no priority", () => {
    const onUpdatePriority = vi.fn();
    renderField(
      "artifact-1",
      ProjectArtifactBoardField.Priority,
      contextOf(treeOf([artifact({ priority: null })]), { onUpdatePriority })
    );

    const editor = screen.getByTestId("priority-editor");
    expect(editor.dataset.priority).toBe("null");
    expect(editor.dataset.className).toContain("opacity-0");
    expect(editor.dataset.className).toContain(
      "group-hover/artifact-card:opacity-100"
    );
    fireEvent.click(editor);
    expect(onUpdatePriority).toHaveBeenCalledExactlyOnceWith(
      "artifact-1",
      "LOW"
    );
  });

  it("leaves a read-only card with no priority empty at its far end", () => {
    const { container } = renderField(
      "artifact-1",
      ProjectArtifactBoardField.Priority,
      contextOf(treeOf([artifact({ priority: null })]))
    );

    expect(container.innerHTML).toBe("");
  });

  it("does not hide the priority editor when a priority is set", () => {
    renderField(
      "artifact-1",
      ProjectArtifactBoardField.Priority,
      contextOf(treeOf([artifact({})]), { onUpdatePriority: vi.fn() })
    );

    expect(screen.getByTestId("priority-editor").dataset.className).toBe(
      "undefined"
    );
  });

  it("shows the unassigned label when the document has no owner and no handlers", () => {
    renderField(
      "artifact-1",
      ProjectArtifactBoardField.Owner,
      contextOf(treeOf([artifact({})]))
    );

    expect(
      screen.getByRole("img", { name: UNASSIGNED_ASSIGNEE_LABEL })
    ).toBeTruthy();
    expect(screen.queryByTestId("user-popover")).toBeNull();
  });

  it("shows the owner's display name without a popover when team members are missing", () => {
    renderField(
      "artifact-1",
      ProjectArtifactBoardField.Owner,
      contextOf(
        treeOf([artifact({ assignee: ASSIGNEE, assigneeId: ASSIGNEE.id })]),
        {
          onUpdateAssignee: vi.fn(),
        }
      )
    );

    expect(screen.getByRole("img", { name: "Ada Lovelace" })).toBeTruthy();
    expect(screen.queryByTestId("user-popover")).toBeNull();
  });

  it("shows the owner without a popover when only team members are provided", () => {
    renderField(
      "artifact-1",
      ProjectArtifactBoardField.Owner,
      contextOf(
        treeOf([artifact({ assignee: ASSIGNEE, assigneeId: ASSIGNEE.id })]),
        {
          teamMembers: [],
        }
      )
    );

    expect(screen.queryByTestId("user-popover")).toBeNull();
  });

  it("opens the user popover with the selected owner and reports picks and clears", () => {
    const onUpdateAssignee = vi.fn();
    renderField(
      "artifact-1",
      ProjectArtifactBoardField.Owner,
      contextOf(
        treeOf([artifact({ assignee: ASSIGNEE, assigneeId: ASSIGNEE.id })]),
        {
          onUpdateAssignee,
          teamMembers: [],
        }
      )
    );

    const popover = screen.getByTestId("user-popover");
    expect(JSON.parse(popover.dataset.value ?? "null")).toEqual({
      id: "user-ada",
      name: "Ada Lovelace",
    });
    fireEvent.click(screen.getByTitle("pick-user"));
    expect(onUpdateAssignee).toHaveBeenLastCalledWith(
      "artifact-1",
      "picked-user"
    );
    fireEvent.click(screen.getByTitle("clear-user"));
    expect(onUpdateAssignee).toHaveBeenLastCalledWith("artifact-1", null);
  });

  it("opens the user popover with no selection for an unassigned document", () => {
    renderField(
      "artifact-1",
      ProjectArtifactBoardField.Owner,
      contextOf(treeOf([artifact({})]), {
        onUpdateAssignee: vi.fn(),
        teamMembers: [],
      })
    );

    expect(screen.getByTestId("user-popover").dataset.value).toBe("null");
    expect(
      screen.getByRole("img", { name: UNASSIGNED_ASSIGNEE_LABEL })
    ).toBeTruthy();
  });

  it("stops click propagation from the owner trigger", () => {
    const onParentClick = vi.fn();
    const outer = mountOuterListener(onParentClick);
    renderField(
      "artifact-1",
      ProjectArtifactBoardField.Owner,
      contextOf(treeOf([artifact({})]), {
        onUpdateAssignee: vi.fn(),
        teamMembers: [],
      }),
      {},
      outer.inner
    );

    fireEvent.click(
      screen.getByRole("img", { name: UNASSIGNED_ASSIGNEE_LABEL })
    );
    expect(onParentClick).not.toHaveBeenCalled();
  });

  it("dates the document by month and day, with its exact time", () => {
    const { container } = renderField(
      "artifact-1",
      ProjectArtifactBoardField.Updated,
      contextOf(treeOf([artifact({})]))
    );

    expect(container.querySelector("time")).toHaveAttribute(
      "datetime",
      TIMESTAMP.toISOString()
    );
    expect(screen.getByText(formatMonthDay(TIMESTAMP))).toBeTruthy();
    expect(screen.getByText(formatDateTime(TIMESTAMP))).toHaveClass("sr-only");
  });

  it("renders nothing for a document field the card has no renderer for", () => {
    const { container } = renderField(
      "artifact-1",
      ProjectArtifactBoardField.Type,
      contextOf(treeOf([artifact({})]))
    );

    expect(container.innerHTML).toBe("");
  });
});

describe("renderProjectBoardField fallback values", () => {
  const emptyContext = () => contextOf(treeOf([]));

  it("renders the stored status value as a choice label", () => {
    renderField("x", ProjectArtifactBoardField.Status, emptyContext(), {
      [ProjectArtifactBoardField.Status]: "Running",
    });

    expect(screen.getByText("Running")).toBeTruthy();
  });

  it("renders the priority label for the stored priority value", () => {
    renderField("x", ProjectArtifactBoardField.Priority, emptyContext(), {
      [ProjectArtifactBoardField.Priority]: Priority.High,
    });

    expect(screen.getByText(priorityLabel(Priority.High))).toBeTruthy();
  });

  it("renders nothing when no priority value is stored", () => {
    const { container } = renderField(
      "x",
      ProjectArtifactBoardField.Priority,
      emptyContext()
    );

    expect(container.innerHTML).toBe("");
  });

  it("names the stored owner on the avatar", () => {
    renderField("x", ProjectArtifactBoardField.Owner, emptyContext(), {
      [ProjectArtifactBoardField.Owner]: "Grace Hopper",
    });

    expect(screen.getByRole("img", { name: "Grace Hopper" })).toBeTruthy();
    expect(screen.queryByText("Grace Hopper")).toBeNull();
  });

  it("renders the stored updated value verbatim", () => {
    renderField("x", ProjectArtifactBoardField.Updated, emptyContext(), {
      [ProjectArtifactBoardField.Updated]: "3 days ago",
    });

    expect(screen.getByText("3 days ago")).toBeTruthy();
  });

  it("renders nothing for a field with no fallback renderer", () => {
    const { container } = renderField(
      "x",
      ProjectArtifactBoardField.Type,
      emptyContext(),
      { [ProjectArtifactBoardField.Type]: "a" }
    );

    expect(container.innerHTML).toBe("");
  });
});

const UNRECOGNIZED_STORED_STATUS = "NOT_A_STATUS";

describe("renderProjectBoardField status of non-document cards (ISS-13522)", () => {
  it.each([ArtifactType.Branch, ArtifactType.Deployment])(
    "shows the canonical Unknown label and explanation for a %s with an unrecognized status",
    (type) => {
      renderField(
        "artifact-1",
        ProjectArtifactBoardField.Status,
        contextOf(
          treeOf([
            artifact({
              status: UNRECOGNIZED_STORED_STATUS,
              subtype: null,
              type,
            }),
          ])
        ),
        { status: UNRECOGNIZED_STORED_STATUS }
      );

      expect(
        screen.getByText(UNKNOWN_ARTIFACT_STATUS_DISPLAY.label)
      ).toBeTruthy();
      expect(screen.queryByText(UNRECOGNIZED_STORED_STATUS)).toBeNull();
      expect(screen.getByTestId("status-tooltip").dataset.label).toBe(
        UNKNOWN_ARTIFACT_STATUS_DISPLAY.tooltip
      );
    }
  );

  it.each([ArtifactType.Branch, ArtifactType.Deployment])(
    "keeps the card's own status text for a %s with a recognized status",
    (type) => {
      renderField(
        "artifact-1",
        ProjectArtifactBoardField.Status,
        contextOf(
          treeOf([
            artifact({ status: BranchStatus.Merged, subtype: null, type }),
          ])
        ),
        { status: BranchStatus.Merged }
      );

      expect(screen.getByText(BranchStatus.Merged)).toBeTruthy();
      expect(
        screen.queryByText(UNKNOWN_ARTIFACT_STATUS_DISPLAY.label)
      ).toBeNull();
    }
  );

  it("never reads a Session as Unknown, whatever its stored status", () => {
    renderField(
      "artifact-1",
      ProjectArtifactBoardField.Status,
      contextOf(
        treeOf([
          artifact({
            status: UNRECOGNIZED_STORED_STATUS,
            subtype: null,
            type: ArtifactType.Session,
          }),
        ])
      ),
      { status: SESSION_STATUS.ACTIVE }
    );

    expect(screen.getByText(SESSION_STATUS.ACTIVE)).toBeTruthy();
    expect(
      screen.queryByText(UNKNOWN_ARTIFACT_STATUS_DISPLAY.label)
    ).toBeNull();
  });
});
