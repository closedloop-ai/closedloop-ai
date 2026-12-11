import {
  ArtifactSubtype,
  ArtifactType,
  LinkType,
} from "@repo/api/src/types/artifact";
import {
  type ArtifactCollaboratorEntry,
  CollaboratorArtifactType,
  DirectCollaboratorSource,
} from "@repo/api/src/types/artifact-collaborators";
import {
  ArtifactStatusEditSurface,
  ArtifactStatusVocabulary,
} from "@repo/api/src/types/artifact-status-contract";
import { BranchStatus } from "@repo/api/src/types/branch";
import {
  BranchIdentityAvailability,
  BranchPersonProvider,
  branchPersonKey,
} from "@repo/api/src/types/branch-identity";
import { Priority } from "@repo/api/src/types/common";
import { IssueStatus } from "@repo/api/src/types/document";
import type {
  DetailedArtifact,
  ProjectTreeDetailsResponse,
} from "@repo/api/src/types/project-tree";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { TagColor, TagEntityType } from "@repo/api/src/types/tag";
import type { useDocumentsPrototypeCustomFields } from "@repo/app/documents/components/documents-prototype-custom-fields";
import {
  ProjectArtifactCell,
  ProjectArtifactListCell,
} from "@repo/app/projects/components/project-artifact-cells";
import { projectArtifactReadModel } from "@repo/app/projects/lib/project-artifact-read-model";
import type { GenericArtifact } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { ArtifactPriorityVariant } from "@repo/app/shared/lib/artifact-priority-ownership";
import { ArtifactStatusVariant } from "@repo/app/shared/lib/artifact-status-view-contract";
import { formatRelativeTimeOrFallback } from "@repo/app/shared/lib/date-utils";
import { UNASSIGNED_ASSIGNEE_LABEL } from "@repo/app/shared/lib/user-utils";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import {
  PRIORITY_LABEL_NONE,
  PRIORITY_LABELS,
} from "@repo/design-system/lib/priority-order";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  type MetadataOverrides,
  metadataOf,
} from "./support/project-artifact-board-fields-fixtures";

vi.mock(
  "@repo/app/artifacts/components/artifact-list-cells",
  async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    ArtifactListCell: (props: {
      collaborators?: { availability: string };
      collaboratorsLoading: boolean;
      columnId: string;
      commentCount?: number;
      document: { id: string; latestVersion?: number };
      relatedLoading: boolean;
      relatedSessions?: { total: number };
      statusTriggerVariant?: string;
    }) => (
      <div
        data-collaborators-availability={props.collaborators?.availability}
        data-collaborators-loading={String(props.collaboratorsLoading)}
        data-column-id={props.columnId}
        data-comment-count={String(props.commentCount)}
        data-document-id={props.document.id}
        data-latest-version={String(props.document.latestVersion)}
        data-related-loading={String(props.relatedLoading)}
        data-related-total={String(props.relatedSessions?.total)}
        data-status-variant={String(props.statusTriggerVariant)}
        data-testid="document-cell"
      />
    ),
    ArtifactListRelatedSessions: (props: {
      data?: { total: number };
      isLoading: boolean;
    }) => (
      <div
        data-loading={String(props.isLoading)}
        data-testid="related-sessions"
        data-total={String(props.data?.total)}
      />
    ),
  })
);

vi.mock("@repo/app/projects/components/project-artifact-title", () => ({
  ProjectArtifactParents: (props: { parents: { id: string }[] }) => (
    <div data-testid="parents">
      {props.parents.map((parent) => parent.id).join(",")}
    </div>
  ),
}));

vi.mock("@repo/app/tags/components/tag-picker", () => ({
  TagPicker: (props: {
    appliedTags: { id: string }[];
    entityId: string;
    entityType: string;
  }) => (
    <div
      data-entity-id={props.entityId}
      data-entity-type={props.entityType}
      data-tag-ids={props.appliedTags.map((tag) => tag.id).join(",")}
      data-testid="tag-picker"
    />
  ),
}));

vi.mock(
  "@repo/app/shared/components/artifact-priority/artifact-priority",
  () => ({
    ArtifactPriority: (props: { priority: string | null; variant: string }) => (
      <div
        data-priority={String(props.priority)}
        data-testid="artifact-priority"
        data-variant={props.variant}
      />
    ),
  })
);

vi.mock("@repo/app/shared/components/artifact-status/artifact-status", () => ({
  ArtifactStatus: (props: {
    variant: string;
    view: { artifactId: string; raw: string | null; vocabulary: string };
  }) => (
    <div
      data-artifact-id={props.view.artifactId}
      data-raw={String(props.view.raw)}
      data-testid="artifact-status"
      data-variant={props.variant}
      data-vocabulary={props.view.vocabulary}
    />
  ),
}));

vi.mock("@repo/app/shared/components/assignee-avatar", () => ({
  AssigneeAvatar: (props: {
    assignee: { id: string } | null;
    disableTooltip?: boolean;
  }) => (
    <div
      data-assignee-id={String(props.assignee?.id)}
      data-disable-tooltip={String(props.disableTooltip)}
      data-testid="assignee-avatar"
    />
  ),
}));

vi.mock(
  "@repo/app/shared/components/collaborators",
  async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    Collaborators: (props: {
      people: readonly unknown[];
      ownerKey?: string | null;
    }) => (
      <div
        data-owner-key={String(props.ownerKey)}
        data-people={JSON.stringify(props.people)}
        data-testid="collaborators"
      />
    ),
  })
);

const TIMESTAMP = new Date("2026-10-19T00:00:00.000Z");
const ASSIGNEE = {
  avatarUrl: null,
  email: "ada@example.test",
  firstName: "Ada",
  id: "user-ada",
  lastName: "Lovelace",
};
const UNAVAILABLE_TITLE = "Unavailable";

function artifact(overrides: Partial<DetailedArtifact> = {}): DetailedArtifact {
  return {
    assignee: null,
    assigneeId: null,
    createdAt: TIMESTAMP,
    createdById: null,
    dueDate: null,
    externalUrl: null,
    id: "artifact-1",
    name: "Artifact",
    organizationId: "org-1",
    priority: Priority.High,
    projectId: "project-1",
    slug: "ISS-1",
    sortOrder: 1,
    status: IssueStatus.InProgress,
    subtype: ArtifactSubtype.Feature,
    type: ArtifactType.Document,
    updatedAt: TIMESTAMP,
    ...overrides,
  };
}

function branch(overrides: Partial<DetailedArtifact> = {}) {
  return artifact({
    id: "branch-1",
    status: "open",
    subtype: null,
    type: ArtifactType.Branch,
    ...overrides,
  });
}

function directEntry(
  availability: BranchIdentityAvailability,
  people: ArtifactCollaboratorEntry["collaborators"]["people"],
  commentCount?: number
): ArtifactCollaboratorEntry {
  return {
    artifactId: "branch-1",
    artifactType: CollaboratorArtifactType.Document,
    collaborators: {
      availability,
      people,
      sources: {
        [DirectCollaboratorSource.Comments]: availability,
        [DirectCollaboratorSource.Creator]: availability,
        [DirectCollaboratorSource.Interactions]: availability,
      },
    },
    commentCount,
  };
}

const noHandlers = {};

function cellProps(
  overrides: Partial<Parameters<typeof ProjectArtifactCell>[0]> & {
    columnId: string;
  }
) {
  return {
    artifact: branch(),
    editHandlers: noHandlers,
    peopleLoading: false,
    relatedLoading: false,
    ...overrides,
  };
}

describe("ProjectArtifactCell column routing", () => {
  it("shows the unavailable marker for tags when the tree did not load them, even on a document", () => {
    render(
      <ProjectArtifactCell
        {...cellProps({ artifact: artifact(), columnId: "tags" })}
      />
    );

    expect(screen.getByTitle(UNAVAILABLE_TITLE)).toBeTruthy();
    expect(screen.queryByTestId("document-cell")).toBeNull();
  });

  it("delegates successfully loaded empty document tags to the existing editable cell", () => {
    render(
      <ProjectArtifactCell
        {...cellProps({ artifact: artifact({ tags: [] }), columnId: "tags" })}
      />
    );
    expect(screen.getByTestId("document-cell").dataset.columnId).toBe("tags");
    expect(screen.queryByTitle(UNAVAILABLE_TITLE)).toBeNull();
  });

  it.each([
    [Priority.Urgent, PRIORITY_LABELS.URGENT],
    [Priority.High, PRIORITY_LABELS.HIGH],
    [Priority.Medium, PRIORITY_LABELS.MEDIUM],
    [Priority.Low, PRIORITY_LABELS.LOW],
    [null, PRIORITY_LABEL_NONE],
  ])(
    "edits Branch priority to %s through the canonical cloud mutation",
    async (priority, label) => {
      const received: { path: string; body: unknown }[] = [];
      render(
        <AppCoreStoryProviders
          apiRoutes={[
            {
              method: "PATCH",
              path: "/branches/*",
              respond: (context) => {
                received.push({ path: context.pathname, body: context.body });
                return { id: "branch-1", priority };
              },
            },
          ]}
        >
          <ProjectArtifactCell
            {...cellProps({
              artifact: branch({ priority: Priority.Low }),
              columnId: "priority",
            })}
          />
        </AppCoreStoryProviders>
      );
      const user = userEvent.setup();
      const trigger = screen.getByRole("button", { name: "Priority: Low" });
      trigger.focus();
      await user.keyboard("{Enter}");
      await user.click(await screen.findByRole("menuitem", { name: label }));
      await waitFor(() => expect(received).toHaveLength(1));
      expect(received[0]).toEqual({
        path: "/branches/branch-1",
        body: {
          priority,
          expectedPriority: Priority.Low,
          surface: ArtifactStatusEditSurface.InlineCell,
        },
      });
    }
  );

  it("keeps Branch priority read-only without a writable API source", () => {
    render(
      <ProjectArtifactCell
        {...cellProps({
          artifact: branch({ priority: Priority.Low }),
          columnId: "priority",
        })}
      />
    );
    expect(screen.getByTestId("artifact-priority").dataset.priority).toBe(
      Priority.Low
    );
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("renders the relative updated time before any kind-specific cell", () => {
    const { rerender } = render(
      <ProjectArtifactCell
        {...cellProps({ artifact: branch(), columnId: "updated" })}
      />
    );
    const expected = formatRelativeTimeOrFallback(TIMESTAMP);
    expect(screen.getByText(expected)).toBeTruthy();

    rerender(
      <ProjectArtifactCell
        {...cellProps({ artifact: artifact(), columnId: "updated" })}
      />
    );
    expect(screen.getByText(expected)).toBeTruthy();
    expect(screen.queryByTestId("document-cell")).toBeNull();
  });

  it("delegates a document to the shared list cell with its people, version and related sessions", () => {
    const people = directEntry(BranchIdentityAvailability.Complete, [], 4);
    render(
      <ProjectArtifactCell
        {...cellProps({
          artifact: artifact({ currentVersion: 9, tags: [] }),
          columnId: "status",
          people,
          peopleLoading: true,
          related: { items: [], total: 5 },
          relatedLoading: true,
          statusVariant: ArtifactStatusVariant.Icon,
        })}
      />
    );

    const cell = screen.getByTestId("document-cell");
    expect(cell.dataset.columnId).toBe("status");
    expect(cell.dataset.documentId).toBe("artifact-1");
    expect(cell.dataset.latestVersion).toBe("9");
    expect(cell.dataset.commentCount).toBe("4");
    expect(cell.dataset.collaboratorsAvailability).toBe(
      BranchIdentityAvailability.Complete
    );
    expect(cell.dataset.collaboratorsLoading).toBe("true");
    expect(cell.dataset.relatedLoading).toBe("true");
    expect(cell.dataset.relatedTotal).toBe("5");
    expect(cell.dataset.statusVariant).toBe(ArtifactStatusVariant.Icon);
  });

  it("passes undefined people evidence through to a document with no entry", () => {
    render(
      <ProjectArtifactCell
        {...cellProps({ artifact: artifact(), columnId: "comments" })}
      />
    );

    const cell = screen.getByTestId("document-cell");
    expect(cell.dataset.commentCount).toBe("undefined");
    expect(cell.dataset.collaboratorsAvailability).toBeUndefined();
    expect(cell.dataset.latestVersion).toBe("undefined");
  });
});

describe("ProjectArtifactCell non-document columns", () => {
  it("shows the assignee's display name and avatar in the owner column", () => {
    render(
      <ProjectArtifactCell
        {...cellProps({
          artifact: branch({ assignee: ASSIGNEE, assigneeId: ASSIGNEE.id }),
          columnId: "owner",
        })}
      />
    );

    expect(screen.getByText("Ada Lovelace")).toBeTruthy();
    const avatar = screen.getByTestId("assignee-avatar");
    expect(avatar.dataset.assigneeId).toBe(ASSIGNEE.id);
    expect(avatar.dataset.disableTooltip).toBe("false");
  });

  it("shows the unassigned label in the owner column without an assignee", () => {
    render(
      <ProjectArtifactCell
        {...cellProps({ artifact: branch(), columnId: "owner" })}
      />
    );

    expect(screen.getByText(UNASSIGNED_ASSIGNEE_LABEL)).toBeTruthy();
    expect(screen.getByTestId("assignee-avatar").dataset.assigneeId).toBe(
      "undefined"
    );
    expect(screen.getByTestId("assignee-avatar").dataset.disableTooltip).toBe(
      "true"
    );
  });

  it("marks collaborators unavailable when no people entry was read", () => {
    render(
      <ProjectArtifactCell
        {...cellProps({ artifact: branch(), columnId: "collaborators" })}
      />
    );

    expect(screen.getByTitle(UNAVAILABLE_TITLE)).toBeTruthy();
    expect(screen.queryByTestId("collaborators")).toBeNull();
  });

  it("shows collaborators as loading, not unavailable, while the people read is in flight", () => {
    render(
      <ProjectArtifactCell
        {...cellProps({
          artifact: branch(),
          columnId: "collaborators",
          peopleLoading: true,
        })}
      />
    );

    expect(screen.getByText("Loading collaborators…")).toBeTruthy();
    expect(screen.queryByTitle(UNAVAILABLE_TITLE)).toBeNull();
    expect(screen.queryByTestId("collaborators")).toBeNull();
  });

  it("marks collaborators unavailable when the evidence itself is unavailable", () => {
    render(
      <ProjectArtifactCell
        {...cellProps({
          artifact: branch(),
          columnId: "collaborators",
          people: directEntry(BranchIdentityAvailability.Unavailable, []),
        })}
      />
    );

    expect(screen.getByTitle(UNAVAILABLE_TITLE)).toBeTruthy();
    expect(screen.queryByTestId("collaborators")).toBeNull();
  });

  it("maps each person to a key, a display name that falls back to login then id, and an optional avatar", () => {
    const named = {
      avatarUrl: "https://avatars.example.test/a.png",
      displayName: "Ada Lovelace",
      id: "gh-1",
      login: "ada",
      provider: BranchPersonProvider.GitHub,
    };
    const loginOnly = {
      id: "gh-2",
      login: "grace",
      provider: BranchPersonProvider.GitHub,
    };
    const idOnly = {
      id: "gh-3",
      provider: BranchPersonProvider.GitHub,
    };
    const linked = {
      displayName: "Linked",
      id: "gh-4",
      provider: BranchPersonProvider.GitHub,
      userId: "user-4",
    };
    render(
      <ProjectArtifactCell
        {...cellProps({
          artifact: branch(),
          columnId: "collaborators",
          people: directEntry(BranchIdentityAvailability.Incomplete, [
            named,
            loginOnly,
            idOnly,
            linked,
          ]),
        })}
      />
    );

    const people = JSON.parse(
      screen.getByTestId("collaborators").dataset.people ?? "[]"
    );
    expect(people).toEqual([
      {
        avatarUrl: "https://avatars.example.test/a.png",
        key: branchPersonKey(named),
        name: "Ada Lovelace",
      },
      { key: branchPersonKey(loginOnly), name: "grace" },
      { key: branchPersonKey(idOnly), name: "gh-3" },
      { key: branchPersonKey(linked), name: "Linked" },
    ]);
    expect(people[3].key).toBe("closedloop:user-4");
  });

  it("hands the row Owner's person key to the stack so it is excluded (ISS-14607)", () => {
    render(
      <ProjectArtifactCell
        {...cellProps({
          artifact: branch({ assigneeId: ASSIGNEE.id }),
          columnId: "collaborators",
          people: directEntry(BranchIdentityAvailability.Complete, []),
        })}
      />
    );

    expect(screen.getByTestId("collaborators").dataset.ownerKey).toBe(
      `${BranchPersonProvider.ClosedLoop}:${ASSIGNEE.id}`
    );
  });

  it("excludes no one on an unassigned row (ISS-14607)", () => {
    render(
      <ProjectArtifactCell
        {...cellProps({
          artifact: branch(),
          columnId: "collaborators",
          people: directEntry(BranchIdentityAvailability.Complete, []),
        })}
      />
    );

    expect(screen.getByTestId("collaborators").dataset.ownerKey).toBe("null");
  });

  it("renders the comment count from the people entry", () => {
    render(
      <ProjectArtifactCell
        {...cellProps({
          artifact: branch(),
          columnId: "comments",
          people: directEntry(BranchIdentityAvailability.Complete, [], 3),
        })}
      />
    );

    expect(screen.getByText("3")).toBeTruthy();
    expect(screen.getByText("3 comments")).toBeTruthy();
  });

  it("renders the comment count as loading while the people read is in flight", () => {
    render(
      <ProjectArtifactCell
        {...cellProps({
          artifact: branch(),
          columnId: "comments",
          people: directEntry(BranchIdentityAvailability.Complete, [], 3),
          peopleLoading: true,
        })}
      />
    );

    expect(screen.getByText("Loading comments")).toBeTruthy();
    expect(screen.queryByText("3")).toBeNull();
  });

  it("renders the tree's comment count without waiting for the people read (AC-5)", () => {
    render(
      <ProjectArtifactCell
        {...cellProps({
          artifact: { ...branch(), commentCount: 4 },
          columnId: "comments",
          peopleLoading: true,
        })}
      />
    );

    expect(screen.getByText("4 comments")).toBeTruthy();
    expect(screen.queryByText("Loading comments")).toBeNull();
  });

  it("prefers the people read's count over the tree's once it arrives (AC-5)", () => {
    render(
      <ProjectArtifactCell
        {...cellProps({
          artifact: { ...branch(), commentCount: 4 },
          columnId: "comments",
          people: directEntry(BranchIdentityAvailability.Complete, [], 5),
        })}
      />
    );

    expect(screen.getByText("5 comments")).toBeTruthy();
  });

  it("renders the comment count as unavailable when no entry was read", () => {
    render(
      <ProjectArtifactCell
        {...cellProps({ artifact: branch(), columnId: "comments" })}
      />
    );

    expect(screen.getByText("comments unavailable")).toBeTruthy();
  });

  it("hands related sessions and their loading flag to the related-sessions cell", () => {
    render(
      <ProjectArtifactCell
        {...cellProps({
          artifact: branch(),
          columnId: "relatedSessions",
          related: { items: [], total: 2 },
          relatedLoading: true,
        })}
      />
    );

    const cell = screen.getByTestId("related-sessions");
    expect(cell.dataset.total).toBe("2");
    expect(cell.dataset.loading).toBe("true");
  });

  it("mounts the tag picker on the artifact with its applied tags", () => {
    render(
      <ProjectArtifactCell
        {...cellProps({
          artifact: branch({
            tags: [
              { color: TagColor.Red, id: "tag-1", name: "one" },
              { color: TagColor.Lime, id: "tag-2", name: "two" },
            ],
          }),
          columnId: "tags",
        })}
      />
    );

    const picker = screen.getByTestId("tag-picker");
    expect(picker.dataset.entityId).toBe("branch-1");
    expect(picker.dataset.entityType).toBe(TagEntityType.Artifact);
    expect(picker.dataset.tagIds).toBe("tag-1,tag-2");
  });

  it("keeps non-Branch priority label-only", () => {
    render(
      <ProjectArtifactCell
        {...cellProps({
          artifact: branch({
            priority: Priority.Low,
            type: ArtifactType.Deployment,
          }),
          columnId: "priority",
        })}
      />
    );

    const priority = screen.getByTestId("artifact-priority");
    expect(priority.dataset.priority).toBe(Priority.Low);
    expect(priority.dataset.variant).toBe(ArtifactPriorityVariant.Label);
  });

  it("reads a session's status in the session vocabulary with the compact variant by default", () => {
    render(
      <ProjectArtifactCell
        {...cellProps({
          artifact: branch({
            id: "session-1",
            status: SESSION_STATUS.ACTIVE,
            type: ArtifactType.Session,
          }),
          columnId: "status",
        })}
      />
    );

    const status = screen.getByTestId("artifact-status");
    expect(status.dataset.vocabulary).toBe(ArtifactStatusVocabulary.Session);
    expect(status.dataset.artifactId).toBe("session-1");
    expect(status.dataset.raw).toBe(SESSION_STATUS.ACTIVE);
    expect(status.dataset.variant).toBe(ArtifactStatusVariant.CompactCell);
  });

  it("reads any other non-document status in the branch vocabulary and honors a status variant override", () => {
    render(
      <ProjectArtifactCell
        {...cellProps({
          artifact: branch({ id: "deploy-1", type: ArtifactType.Deployment }),
          columnId: "status",
          statusVariant: ArtifactStatusVariant.Icon,
        })}
      />
    );

    const status = screen.getByTestId("artifact-status");
    expect(status.dataset.vocabulary).toBe(ArtifactStatusVocabulary.Branch);
    expect(status.dataset.variant).toBe(ArtifactStatusVariant.Icon);
  });

  it("reads a Branch's canonical status from the tree, so a draft PR shows Draft (AC-3)", () => {
    render(
      <ProjectArtifactCell
        {...cellProps({
          artifact: branch({
            branchStatus: BranchStatus.Draft,
            status: "OPEN",
          }),
          columnId: "status",
        })}
      />
    );

    const status = screen.getByTestId("artifact-status");
    expect(status.dataset.vocabulary).toBe(ArtifactStatusVocabulary.Branch);
    expect(status.dataset.raw).toBe(BranchStatus.Draft);
  });

  it("falls back to the raw PR state for a Branch when an older server omits the canonical status (AC-3)", () => {
    render(
      <ProjectArtifactCell
        {...cellProps({
          artifact: branch({ status: "OPEN" }),
          columnId: "status",
        })}
      />
    );

    expect(screen.getByTestId("artifact-status").dataset.raw).toBe("OPEN");
  });

  it("shows the unavailable marker for a column it has no cell for", () => {
    render(
      <ProjectArtifactCell
        {...cellProps({ artifact: branch(), columnId: "currentVersion" })}
      />
    );

    expect(screen.getByTitle(UNAVAILABLE_TITLE)).toBeTruthy();
  });
});

describe("ProjectArtifactListCell", () => {
  const parent = artifact({ id: "parent-1" });
  const nested = branch({ id: "branch-1" });
  const tree: ProjectTreeDetailsResponse = {
    externalParents: [],
    nodes: [
      {
        children: [
          {
            ...nested,
            depth: 1,
            linkType: LinkType.Produces,
            parentId: "parent-1",
          },
        ],
        root: parent,
      },
    ],
  };
  const model = projectArtifactReadModel(tree);
  const row = (id: string) => ({ id }) as GenericArtifact;

  function metadata(overrides: MetadataOverrides = {}) {
    return metadataOf({
      relatedResults: { "branch-1": { items: [], total: 8 } },
      ...overrides,
    });
  }

  function customFields(
    renderCell: (...args: unknown[]) => ReactNode | undefined
  ) {
    return { renderCell } as ReturnType<
      typeof useDocumentsPrototypeCustomFields
    >;
  }

  it("shows the unavailable marker when the row has no artifact in the model", () => {
    const renderCell = vi.fn();
    render(
      <ProjectArtifactListCell
        columnId="status"
        customFields={customFields(renderCell)}
        editHandlers={noHandlers}
        metadata={metadata()}
        model={model}
        row={row("missing")}
      />
    );

    expect(screen.getByTitle(UNAVAILABLE_TITLE)).toBeTruthy();
    expect(renderCell).not.toHaveBeenCalled();
  });

  it("renders the parent column from the read model without consulting custom fields", () => {
    const renderCell = vi.fn();
    render(
      <ProjectArtifactListCell
        columnId="parent"
        customFields={customFields(renderCell)}
        editHandlers={noHandlers}
        metadata={metadata()}
        model={model}
        row={row("branch-1")}
      />
    );

    expect(screen.getByTestId("parents").textContent).toBe("parent-1");
    expect(renderCell).not.toHaveBeenCalled();
  });

  it("prefers a custom field cell and tells it which artifact and column it renders", () => {
    const renderCell = vi.fn(() => <span>custom value</span>);
    render(
      <ProjectArtifactListCell
        columnId="custom:field"
        customFields={customFields(renderCell)}
        editHandlers={noHandlers}
        metadata={metadata()}
        model={model}
        row={row("branch-1")}
      />
    );

    expect(screen.getByText("custom value")).toBeTruthy();
    expect(renderCell).toHaveBeenCalledExactlyOnceWith(
      { customFields: undefined, id: "branch-1", title: "Artifact" },
      "custom:field"
    );
    expect(screen.queryByTitle(UNAVAILABLE_TITLE)).toBeNull();
  });

  it("renders nothing when the custom renderer answers null, which still counts as an answer", () => {
    const { container } = render(
      <ProjectArtifactListCell
        columnId="status"
        customFields={customFields(() => null)}
        editHandlers={noHandlers}
        metadata={metadata()}
        model={model}
        row={row("branch-1")}
      />
    );

    expect(container.innerHTML).toBe("");
  });

  it("falls through to the built-in cell with the row's own metadata", () => {
    render(
      <ProjectArtifactListCell
        columnId="relatedSessions"
        customFields={customFields(() => undefined)}
        editHandlers={noHandlers}
        metadata={metadata()}
        model={model}
        row={row("branch-1")}
      />
    );

    const cell = screen.getByTestId("related-sessions");
    expect(cell.dataset.total).toBe("8");
    expect(cell.dataset.loading).toBe("false");
  });

  it("passes the related-sessions loading flag to the built-in cell", () => {
    render(
      <ProjectArtifactListCell
        columnId="relatedSessions"
        customFields={customFields(() => undefined)}
        editHandlers={noHandlers}
        metadata={metadata({ relatedLoading: true })}
        model={model}
        row={row("branch-1")}
      />
    );

    const cell = screen.getByTestId("related-sessions");
    expect(cell.dataset.loading).toBe("true");
    expect(cell.dataset.total).toBe("undefined");
  });

  it("feeds the built-in comments cell the row's own people entry", () => {
    const people = new Map([
      ["branch-1", directEntry(BranchIdentityAvailability.Complete, [], 6)],
    ]);
    render(
      <ProjectArtifactListCell
        columnId="comments"
        customFields={customFields(() => undefined)}
        editHandlers={noHandlers}
        metadata={metadata({ people })}
        model={model}
        row={row("branch-1")}
      />
    );

    expect(screen.getByText("6 comments")).toBeTruthy();
  });
});
