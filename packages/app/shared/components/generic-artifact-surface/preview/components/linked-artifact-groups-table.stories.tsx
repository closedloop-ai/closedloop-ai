import { ArtifactType } from "@repo/api/src/types/artifact";
import { ArtifactStatusVocabulary } from "@repo/api/src/types/artifact-status-contract";
import { DocumentStatus, IssueStatus } from "@repo/api/src/types/document";
import type { BasicUser } from "@repo/api/src/types/user";
import { artifactStatusView } from "@repo/app/shared/lib/artifact-status-adapter";
import type { Meta, StoryObj } from "@storybook/react";
import { useMemo, useState } from "react";
import { expect, userEvent, within } from "storybook/test";
import { ArtifactTypeIcons } from "./artifact-icons";
import {
  LINKED_ARTIFACT_ASSIGNEE_COLUMN_LABEL,
  LINKED_ARTIFACT_STATUS_COLUMN_LABEL,
  LinkedArtifactGroupsTable,
  type LinkedArtifactTableGroup,
  type LinkedArtifactTableRow,
} from "./artifact-linked-artifacts-table";
import {
  type GroupedArtifactType,
  LINKED_ARTIFACT_GROUP_HEADINGS,
} from "./linked-artifact-groups";
import {
  type LinkedArtifactsEditing,
  LinkedArtifactsEditingContext,
} from "./linked-artifacts-editing";

const LONG_LIST_LENGTH = 176;
const ISS_0004_ROW = /ISS-0004/;

const TAYLOR: BasicUser = {
  avatarUrl: null,
  email: "taylor.morgan@example.com",
  firstName: "Taylor",
  id: "fixture-user-taylor",
  lastName: "Morgan",
};

const ISSUE_STATUSES = [
  IssueStatus.Done,
  IssueStatus.InProgress,
  IssueStatus.Todo,
] as const;

/**
 * The grouped linked-artifacts table on every Details tab (PLN-2175): one
 * titled group per artifact type, no Type column, every row drawn. Columns are
 * the artifact, its Status and its Assignee (ISS-14863); a session leaves both
 * blank, a pull request states its lifecycle.
 *
 * Controls: none. Each story is one fixed set of groups, shaped as the mapper
 * emits them, so the sandbox cannot assemble a row the mapper never draws.
 */
// No controls: each story is one fixed set of groups, shaped as the mapper emits them.
const meta = {
  title: "Composites/Shared/Artifact Detail/Linked Artifact Groups Table",
  component: LinkedArtifactGroupsTable,
  tags: ["stable"],
  parameters: { controls: { disable: true }, layout: "padded" },
  args: { groups: branchGroups() },
} satisfies Meta<typeof LinkedArtifactGroupsTable>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas
        .getAllByRole("heading", { level: 3 })
        .map((heading) => heading.textContent)
    ).toEqual([
      LINKED_ARTIFACT_GROUP_HEADINGS[ArtifactType.Document],
      LINKED_ARTIFACT_GROUP_HEADINGS[ArtifactType.Session],
    ]);
    // ISS-14863: Status and Assignee, no Relationship.
    await expect(
      canvas.getAllByText(LINKED_ARTIFACT_STATUS_COLUMN_LABEL)
    ).toHaveLength(2);
    await expect(
      canvas.getAllByText(LINKED_ARTIFACT_ASSIGNEE_COLUMN_LABEL)
    ).toHaveLength(2);
    await expect(canvas.queryByText("Relationship")).toBeNull();
    await expect(canvas.getByText("Unassigned")).toBeVisible();
  },
};

export const Dark: Story = { globals: { theme: "dark" } };

/** A phone-width column: names truncate, status keeps its column, the assignee is its avatar. */
export const Narrow: Story = {
  decorators: [
    (StoryFn) => (
      <div className="max-w-[390px]">
        <StoryFn />
      </div>
    ),
  ],
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

export const LongList: Story = {
  args: {
    groups: [
      group(
        ArtifactType.Document,
        Array.from({ length: LONG_LIST_LENGTH }, (_, index) =>
          longListRow(index)
        )
      ),
    ],
  },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getAllByRole("link").length).toBe(
      LONG_LIST_LENGTH
    );
  },
};

export const WithInlineEditing: Story = {
  args: { groups: editableGroups() },
  render: (args) => <EditableLinkedArtifactGroupsTable {...args} />,
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getAllByRole("button", { name: "More actions" })
        .length
    ).toBe(2);
  },
};

/**
 * One artifact linked twice (Produces and Related to) is one row (Nerys Applethwaite
 * 2026-12-01, ISS-14863), and its one Unlink removes both links, so the row
 * goes.
 */
export const OneRowForTwoLinks: Story = {
  args: { groups: editableGroups() },
  render: (args) => <EditableLinkedArtifactGroupsTable {...args} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getAllByText("ISS-0004")).toHaveLength(1);
    await userEvent.click(
      canvas.getByRole("button", {
        description: ISS_0004_ROW,
        name: "More actions",
      })
    );
    const page = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      await page.findByRole("menuitem", { name: "Unlink" })
    );
    await expect(canvas.queryByText("ISS-0004")).toBeNull();
    await expect(canvas.getByText("SES-0001")).toBeVisible();
  },
};

export const CollapseAndExpandGroup: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const documents = canvas.getByRole("button", {
      name: LINKED_ARTIFACT_GROUP_HEADINGS[ArtifactType.Document],
    });
    const sessions = canvas.getByRole("button", {
      name: LINKED_ARTIFACT_GROUP_HEADINGS[ArtifactType.Session],
    });

    await userEvent.click(documents);
    await expect(documents).toHaveAttribute("aria-expanded", "false");
    await expect(canvas.queryByText("ISS-0004")).toBeNull();
    await expect(canvas.queryByText("PRD-0002")).toBeNull();
    await expect(sessions).toHaveAttribute("aria-expanded", "true");
    await expect(canvas.getByText("SES-0001")).toBeVisible();

    await userEvent.click(documents);
    await expect(documents).toHaveAttribute("aria-expanded", "true");
    await expect(canvas.getByText("ISS-0004")).toBeVisible();
    await expect(canvas.getByText("PRD-0002")).toBeVisible();
  },
};

function EditableLinkedArtifactGroupsTable({
  groups: initialGroups,
}: {
  groups: readonly LinkedArtifactTableGroup[];
}) {
  const [groups, setGroups] = useState(initialGroups);
  const editing = useMemo<LinkedArtifactsEditing>(
    () => ({
      addControl: null,
      // A row goes once every link it stands for is removed.
      onRemove: (linkIds) =>
        setGroups((current) =>
          current.map((each) => ({
            ...each,
            rows: each.rows.filter(
              (row) =>
                !row.linkIds?.length ||
                row.linkIds.some((linkId) => !linkIds.includes(linkId))
            ),
          }))
        ),
      pendingLinkIds: new Set(),
    }),
    []
  );
  return (
    <LinkedArtifactsEditingContext.Provider value={editing}>
      <LinkedArtifactGroupsTable groups={groups} />
    </LinkedArtifactsEditingContext.Provider>
  );
}

/**
 * The PRD row's link is sync-owned, so it has none; ISS-0004 is linked twice
 * (Produces and Related to), as the mapper merges it (ISS-14863).
 */
function editableGroups(): LinkedArtifactTableGroup[] {
  return branchGroups().map((each) => ({
    ...each,
    rows: each.rows.map((row) => ({
      ...row,
      linkIds: editableLinkIds(row.key),
    })),
  }));
}

function editableLinkIds(key: string): readonly string[] {
  if (key === "PRD-0002") {
    return [];
  }
  return key === "ISS-0004"
    ? [`link-produces-${key}`, `link-related-${key}`]
    : [`link-${key}`];
}

function group(
  type: GroupedArtifactType,
  rows: readonly LinkedArtifactTableRow[]
): LinkedArtifactTableGroup {
  return { heading: LINKED_ARTIFACT_GROUP_HEADINGS[type], key: type, rows };
}

function documentRow(
  slug: string,
  name: string,
  status: string = IssueStatus.InProgress,
  assignee: BasicUser | null = TAYLOR
): LinkedArtifactTableRow {
  return {
    assignee,
    href: `#${slug}`,
    icon: ArtifactTypeIcons.Issue,
    key: slug,
    name,
    slug,
    statusView: artifactStatusView(
      slug,
      ArtifactStatusVocabulary.Issue,
      status
    ),
  };
}

function longListRow(index: number): LinkedArtifactTableRow {
  return documentRow(
    `ISS-${1000 + index}`,
    `Fixture: issue ${index + 1}`,
    ISSUE_STATUSES[index % ISSUE_STATUSES.length],
    index % 4 === 3 ? null : TAYLOR
  );
}

function branchGroups(): LinkedArtifactTableGroup[] {
  return [
    group(ArtifactType.Document, [
      documentRow("ISS-0004", "Fixture: Branch details tab", IssueStatus.Done),
      {
        assignee: null,
        href: "#PRD-0002",
        icon: ArtifactTypeIcons.Document,
        key: "PRD-0002",
        name: "",
        slug: "PRD-0002",
        statusView: artifactStatusView(
          "PRD-0002",
          ArtifactStatusVocabulary.Document,
          DocumentStatus.InReview
        ),
      },
    ]),
    group(ArtifactType.Session, [
      {
        href: "#SES-0001",
        icon: ArtifactTypeIcons.Session,
        key: "SES-0001",
        name: "Fixture: Rebuild Storybook after component tests stalled",
        slug: "SES-0001",
      },
    ]),
  ];
}
