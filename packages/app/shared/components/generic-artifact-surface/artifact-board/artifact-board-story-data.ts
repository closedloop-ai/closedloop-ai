import { UNASSIGNED_ASSIGNEE_LABEL } from "@repo/app/shared/lib/user-utils";
import { STORY_PEOPLE } from "@repo/app/shared/storybook/story-people";
import { TablePriority } from "@repo/design-system/components/ui/table-cell-semantic-primitives";
import { PRIORITY_LABEL_NONE } from "@repo/design-system/lib/priority-order";
import {
  type ArtifactBoardFieldDefinition,
  ArtifactBoardFieldSlot,
  type ArtifactBoardItem,
  type ArtifactBoardLane,
} from "./artifact-board-model";

export const FIELD_OPTIONS = [
  "owner",
  "updated",
  "priority",
  "status",
  "collaborators",
  "tags",
  "type",
] as const;
export const DEFAULT_VISIBLE_FIELD_IDS = ["owner", "updated", "priority"];
const FIELD_SLOTS: Record<string, ArtifactBoardFieldSlot> = {
  owner: ArtifactBoardFieldSlot.Start,
  priority: ArtifactBoardFieldSlot.End,
  updated: ArtifactBoardFieldSlot.Start,
};
export const CHILD_TITLE = "Implement canonical champion";

export const STORY_FIELDS = FIELD_OPTIONS.filter(
  (field) => field !== "type"
).map(
  (id): ArtifactBoardFieldDefinition => ({
    id,
    label: id[0]!.toUpperCase() + id.slice(1),
    slot: FIELD_SLOTS[id] ?? ArtifactBoardFieldSlot.Detail,
  })
);

export const STORY_ITEMS: readonly ArtifactBoardItem[] = [
  storyItem({
    id: "artifact-root-1",
    slug: "ISS-2481",
    status: "Todo",
    title: "Unified artifact experience",
    typeLabel: "Issue",
    owner: STORY_PEOPLE.kai.name,
    priority: TablePriority.Urgent,
    tags: ["Foundations", "UX"],
    updated: "2026-11-25T09:40:00.000Z",
  }),
  storyItem({
    id: "artifact-child-1",
    rootId: "artifact-root-1",
    parentId: "artifact-root-1",
    slug: "DOC-184",
    status: "Approved",
    title: CHILD_TITLE,
    typeLabel: "Document",
    owner: STORY_PEOPLE.grace.name,
    priority: TablePriority.High,
    tags: ["Principles"],
    updated: "2026-11-13T15:10:00.000Z",
  }),
  storyItem({
    id: "artifact-root-5",
    slug: "ISS-14524",
    status: "Todo",
    title:
      "Board cards: avatar, updated time and priority on one row, with status above only where the lanes do not say it",
    typeLabel: "Issue",
    owner: STORY_PEOPLE.elena.name,
    priority: TablePriority.High,
    tags: ["Design system"],
    updated: "2026-11-25T09:28:00.000Z",
  }),
  storyItem({
    id: "artifact-root-6",
    slug: "ISS-13522",
    status: "Todo",
    title:
      "Show branches and deployments with an unknown status in their own lane",
    typeLabel: "Issue",
    owner: null,
    priority: null,
    tags: ["Projects"],
    updated: "2026-11-04T11:00:00.000Z",
  }),
  storyItem({
    id: "artifact-root-2",
    slug: "PRD-706",
    status: "In Progress",
    title: "Prototype componentization and production rollout",
    typeLabel: "PRD",
    owner: STORY_PEOPLE.daveth.name,
    priority: TablePriority.High,
    tags: ["Design system", "Platform"],
    updated: "2026-11-25T07:40:00.000Z",
  }),
  storyItem({
    id: "artifact-root-7",
    slug: "ISS-12796",
    status: "In Progress",
    title: "Turn the Datadog exporters back on behind a monitor downtime",
    typeLabel: "Issue",
    owner: STORY_PEOPLE.tomas.name,
    priority: TablePriority.Low,
    tags: ["Observability"],
    updated: "2026-11-20T16:20:00.000Z",
  }),
  storyItem({
    id: "artifact-root-8",
    slug: "DOC-212",
    status: "In Progress",
    title: "Board card anatomy",
    typeLabel: "Document",
    owner: STORY_PEOPLE.priya.name,
    priority: null,
    tags: ["Design system"],
    updated: "2026-11-25T09:00:00.000Z",
  }),
  storyItem({
    id: "artifact-root-3",
    slug: "PLN-1936",
    status: "In Review",
    title: "Gridview champion contract",
    typeLabel: "Implementation Plan",
    owner: STORY_PEOPLE.samuel.name,
    priority: TablePriority.Medium,
    tags: ["Governance"],
    updated: "2026-11-24T17:45:00.000Z",
  }),
  storyItem({
    id: "artifact-root-9",
    slug: "ISS-14155",
    status: "In Review",
    title:
      "Wrap long unbroken tokens inside board card titles instead of overflowing the lane",
    typeLabel: "Issue",
    owner: STORY_PEOPLE.amara.name,
    priority: TablePriority.Medium,
    tags: ["Artifact Board"],
    updated: "2026-11-25T03:30:00.000Z",
  }),
  storyItem({
    id: "artifact-root-10",
    slug: "PLN-2311",
    status: "In Review",
    title: "Storybook sweep: split the merge-group shards by story weight",
    typeLabel: "Implementation Plan",
    owner: STORY_PEOPLE.grace.name,
    priority: null,
    tags: ["Storybook"],
    updated: "2026-11-21T10:05:00.000Z",
  }),
  storyItem({
    id: "artifact-root-4",
    slug: "DOC-1838",
    status: "Approved",
    title: "Artifact interaction principles",
    typeLabel: "Document",
    owner: STORY_PEOPLE.leila.name,
    priority: TablePriority.Low,
    tags: ["Product", "Research"],
    updated: "2026-11-11T14:00:00.000Z",
  }),
  storyItem({
    id: "artifact-root-11",
    slug: "PRD-798",
    status: "Approved",
    title: "Documents and Issues: one list, one board and one detail page",
    typeLabel: "PRD",
    owner: STORY_PEOPLE.elena.name,
    priority: TablePriority.Urgent,
    tags: ["Documents"],
    updated: "2026-11-22T12:15:00.000Z",
  }),
  storyItem({
    id: "artifact-root-12",
    slug: "PLN-2099",
    status: "Approved",
    title: "Document sync service on Hocuspocus",
    typeLabel: "Implementation Plan",
    owner: null,
    priority: TablePriority.Medium,
    tags: ["Platform"],
    updated: "2025-10-21T09:00:00.000Z",
  }),
];
export const ROOT_IDS = [
  "artifact-root-1",
  "artifact-root-2",
  "artifact-root-3",
  "artifact-root-4",
  ...STORY_ITEMS.filter(
    (item) =>
      item.id === item.rootId &&
      ![
        "artifact-root-1",
        "artifact-root-2",
        "artifact-root-3",
        "artifact-root-4",
      ].includes(item.id)
  ).map((item) => item.id),
];

export const VIRTUAL_ROOT_IDS = Array.from(
  { length: 80 },
  (_, index) => `virtual-root-${index}`
);
export const VIRTUAL_ITEMS: readonly ArtifactBoardItem[] = VIRTUAL_ROOT_IDS.map(
  (id, index) =>
    storyItem({
      id,
      owner: STORY_PEOPLE.kai.name,
      priority: TablePriority.Medium,
      slug: `ISS-${index + 1}`,
      status: "Todo",
      tags: ["Foundations"],
      title: `Virtualized artifact ${index + 1}`,
      typeLabel: "Issue",
      updated: "2026-11-25T09:40:00.000Z",
    })
);
export const VIRTUAL_LANES: readonly ArtifactBoardLane[] = [
  {
    count: 120,
    id: "todo",
    label: "Todo",
    rootIds: VIRTUAL_ROOT_IDS,
  },
];

export const OVERFLOW_ITEMS: readonly ArtifactBoardItem[] = Array.from(
  { length: 8 },
  (_, index) =>
    storyItem({
      id: `overflow-root-${index + 1}`,
      laneId: `lane-${index + 1}`,
      owner: STORY_PEOPLE.kai.name,
      priority: TablePriority.Medium,
      slug: `ISS-${720 + index}`,
      status: `Lane ${index + 1}`,
      tags: ["Artifact Board"],
      title: `Overflow artifact ${index + 1}`,
      typeLabel: "Issue",
      updated: "2026-11-25T09:40:00.000Z",
    })
);
export const OVERFLOW_LANES: readonly ArtifactBoardLane[] = OVERFLOW_ITEMS.map(
  (item) => ({
    id: item.laneId,
    label: String(item.fieldValues.status),
    rootIds: [item.id],
  })
);

function storyItem(input: {
  id: string;
  laneId?: string;
  owner: string | null;
  parentId?: string | null;
  priority: TablePriority | null;
  rootId?: string;
  slug: string;
  status: string;
  tags: readonly string[];
  title: string;
  typeLabel: string;
  updated: string;
}): ArtifactBoardItem {
  return {
    id: input.id,
    fieldValues: {
      collaborators: [STORY_PEOPLE.kai.name, STORY_PEOPLE.samuel.name],
      owner: input.owner ?? UNASSIGNED_ASSIGNEE_LABEL,
      priority: input.priority,
      status: input.status,
      tags: input.tags,
      type: input.typeLabel,
      updated: input.updated,
    },
    laneId: input.laneId ?? laneId(input.status),
    parentId: input.parentId ?? null,
    rootId: input.rootId ?? input.id,
    slug: input.slug,
    title: input.title,
    typeLabel: input.typeLabel,
  };
}

export function storyLanes(
  groupBy: string,
  includeEmptyLane: boolean
): ArtifactBoardLane[] {
  const roots = STORY_ITEMS.filter((item) => item.id === item.rootId);
  const valueFor = (item: ArtifactBoardItem) => {
    const value = item.fieldValues[groupBy];
    return Array.isArray(value) ? value[0] : String(value ?? "");
  };
  const values = [...new Set(roots.map(valueFor))];
  const lanes = values.map((value) => ({
    id: laneId(value || "none"),
    label: value || PRIORITY_LABEL_NONE,
    rootIds: roots
      .filter((item) => valueFor(item) === value)
      .map((item) => item.id),
  }));
  if (includeEmptyLane && groupBy === "status") {
    lanes.splice(3, 0, { id: "blocked", label: "Blocked", rootIds: [] });
  }
  return lanes;
}

function laneId(value: string) {
  return value.toLowerCase().replaceAll(" ", "_");
}
