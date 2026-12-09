import {
  ARTIFACT_STATUS_DETAIL,
  DISPLAYED_ARTIFACT_STATUS,
} from "@repo/api/src/types/artifact-status";
import {
  ARTIFACT_STATUS_DETAIL_LABELS,
  ARTIFACT_STATUS_DISPLAY_LABELS,
} from "@repo/api/src/types/artifact-status-display";
import { DocumentType } from "@repo/api/src/types/document";
import {
  ActivityArtifactKind,
  ActivityCard,
} from "@repo/app/documents/components/feed-sidebar/sources/activity-card";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";
import {
  ACTIVITY_CATALOG,
  ACTIVITY_FIXTURE_LINKS,
  ACTIVITY_FIXTURE_NOW,
  ACTIVITY_QUERY_DATA,
  type ActivityCatalogId,
  C02_ACTOR_VARIANTS,
  LONG_VALUE_ROW,
  MISSING_USER_ROW,
} from "./activity-catalog.fixtures";
import {
  type ActivityTimelineRow,
  ActivityTimelineRowKind,
} from "./activity-timeline";

const meta = {
  title: "Composites/Shared/Activity/Activity Card",
  component: ActivityCard,
  tags: ["stable", "autodocs"],
  parameters: {
    layout: "padded",
    appCore: { queryData: ACTIVITY_QUERY_DATA },
  },
  decorators: [
    (Story) => (
      <div className="max-w-2xl">
        <Story />
      </div>
    ),
  ],
  argTypes: {
    artifactKind: {
      control: "select",
      options: Object.values(ActivityArtifactKind),
    },
    documentType: { control: "select", options: Object.values(DocumentType) },
    item: { control: false },
    links: { control: false },
    now: { control: false },
  },
  args: {
    item: activityItem(ACTIVITY_CATALOG.C02.row),
    artifactKind: ActivityArtifactKind.Document,
    documentType: DocumentType.Feature,
    links: ACTIVITY_FIXTURE_LINKS,
    now: ACTIVITY_FIXTURE_NOW,
  },
} satisfies Meta<typeof ActivityCard>;

export default meta;
type Story = StoryObj<typeof meta>;

function activityItem(row: ActivityTimelineRow) {
  if (row.kind !== ActivityTimelineRowKind.Activity) {
    throw new Error("Activity Card stories render activity rows only");
  }
  return row.item;
}

function catalogStory(id: ActivityCatalogId): Omit<Story, "name"> {
  const entry = ACTIVITY_CATALOG[id];
  return {
    args: {
      item: activityItem(entry.row),
      artifactKind: entry.artifactKind,
      documentType: entry.documentType ?? DocumentType.Feature,
    },
    parameters: {
      docs: {
        description: {
          story: [
            `${entry.id} · ${entry.name}. Availability: ${entry.availability}`,
            entry.note,
          ]
            .filter(Boolean)
            .join(" "),
        },
      },
    },
  };
}

export const C01DocumentCreated: Story = {
  name: "C01 Document Created",
  ...catalogStory("C01"),
};
export const C02SingleStatusEdit: Story = {
  name: "C02 Single Status Edit",
  ...catalogStory("C02"),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Emily Carter")).toBeVisible();
    await expect(
      canvas.getByText(
        ARTIFACT_STATUS_DETAIL_LABELS[ARTIFACT_STATUS_DETAIL.DocumentDrafting]
      )
    ).toBeVisible();
    await expect(
      canvas.getByText(
        ARTIFACT_STATUS_DISPLAY_LABELS[DISPLAYED_ARTIFACT_STATUS.InReview]
      )
    ).toBeVisible();
    await expect(canvasElement.querySelector("time")).toBeVisible();
  },
};
export const C03BulkStatusMove: Story = {
  name: "C03 Bulk Status Move",
  ...catalogStory("C03"),
};
export const C04DependentAutoUnblocked: Story = {
  name: "C04 Dependent Auto-Unblocked",
  ...catalogStory("C04"),
};
export const C05SessionStatusViaGroupingWrite: Story = {
  name: "C05 Session Status via Grouping Write",
  ...catalogStory("C05"),
};
export const C06SessionStatusByIngest: Story = {
  name: "C06 Session Status by Ingest",
  ...catalogStory("C06"),
};
export const C07StaleSessionReaped: Story = {
  name: "C07 Stale Session Reaped",
  ...catalogStory("C07"),
};
export const C08AssigneeChanged: Story = {
  name: "C08 Assignee Changed",
  ...catalogStory("C08"),
};
export const C09ApproverChanged: Story = {
  name: "C09 Approver Changed",
  ...catalogStory("C09"),
};
export const C10SessionOwnerChanged: Story = {
  name: "C10 Session Owner Changed",
  ...catalogStory("C10"),
};
export const C11SessionOwnersBulkAssigned: Story = {
  name: "C11 Session Owners Bulk-Assigned",
  ...catalogStory("C11"),
};
export const C12TitleChanged: Story = {
  name: "C12 Title Changed",
  ...catalogStory("C12"),
};
export const C13DueDateChanged: Story = {
  name: "C13 Due Date Changed",
  ...catalogStory("C13"),
};
export const C14PriorityChanged: Story = {
  name: "C14 Priority Changed",
  ...catalogStory("C14"),
};
export const C15PrioritiesBulkChanged: Story = {
  name: "C15 Priorities Bulk-Changed",
  ...catalogStory("C15"),
};
export const C16SessionPriorityChanged: Story = {
  name: "C16 Session Priority Changed",
  ...catalogStory("C16"),
};
export const C17BranchPriorityChanged: Story = {
  name: "C17 Branch Priority Changed",
  ...catalogStory("C17"),
};
export const C18SessionPrioritySeededBySync: Story = {
  name: "C18 Session Priority Seeded by Sync",
  ...catalogStory("C18"),
};
export const C19DocumentProjectChanged: Story = {
  name: "C19 Document Project Changed",
  ...catalogStory("C19"),
};
export const C20BatchMoveBetweenProjects: Story = {
  name: "C20 Batch Move Between Projects",
  ...catalogStory("C20"),
};
export const C21SessionProjectChanged: Story = {
  name: "C21 Session Project Changed",
  ...catalogStory("C21"),
};
export const C22SessionProjectChangedByIngest: Story = {
  name: "C22 Session Project Changed by Ingest",
  ...catalogStory("C22"),
};
export const C23SessionRenamed: Story = {
  name: "C23 Session Renamed",
  ...catalogStory("C23"),
};
export const C24SessionNameSeededBySync: Story = {
  name: "C24 Session Name Seeded by Sync",
  ...catalogStory("C24"),
};
export const C25TagAddedInBatch: Story = {
  name: "C25 Tag Added in Batch",
  ...catalogStory("C25"),
};
export const C26SingleSessionTagAdded: Story = {
  name: "C26 Single Session Tag Added",
  ...catalogStory("C26"),
};
export const C27SingleSessionTagRemoved: Story = {
  name: "C27 Single Session Tag Removed",
  ...catalogStory("C27"),
};
export const C28SingleBranchTagAdded: Story = {
  name: "C28 Single Branch Tag Added",
  ...catalogStory("C28"),
};
export const C29SingleBranchTagRemoved: Story = {
  name: "C29 Single Branch Tag Removed",
  ...catalogStory("C29"),
};
export const C30MonitoredBranchTargetRetained: Story = {
  name: "C30 Monitored Branch Target Retained",
  ...catalogStory("C30"),
};
export const C31MonitoredPrTargetRetained: Story = {
  name: "C31 Monitored PR Target Retained",
  ...catalogStory("C31"),
};
export const P1VersionCreated: Story = {
  name: "P1 Version Created",
  ...catalogStory("P1"),
};
export const P2Derivation: Story = {
  name: "P2 Derivation",
  ...catalogStory("P2"),
};

export const C02Human: Story = {
  name: "C02 Human",
  args: { item: activityItem(C02_ACTOR_VARIANTS.human) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Emily Carter")).toBeVisible();
    await expect(canvas.queryByText("API", { exact: true })).toBeNull();
  },
};

export const C02AgentApi: Story = {
  name: "C02 Agent (API)",
  args: { item: activityItem(C02_ACTOR_VARIANTS.agent) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Emily Carter")).toBeVisible();
    await expect(canvas.getByText("API", { exact: true })).toBeVisible();
  },
};

export const C02System: Story = {
  name: "C02 System",
  args: { item: activityItem(C02_ACTOR_VARIANTS.system) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("System")).toBeVisible();
    await expect(canvas.queryByText("API", { exact: true })).toBeNull();
  },
};

export const LongValueTruncation: Story = {
  name: "Long Value Truncation",
  args: { item: activityItem(LONG_VALUE_ROW) },
};

export const MissingUser: Story = {
  name: "Missing User",
  args: { item: activityItem(MISSING_USER_ROW) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getAllByText("Unknown user").length).toBe(2);
  },
};

export const Dark: Story = {
  ...catalogStory("C03"),
  globals: { theme: "dark" },
};
