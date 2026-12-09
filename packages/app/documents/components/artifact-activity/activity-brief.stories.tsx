import { DocumentType } from "@repo/api/src/types/document";
import { ActivityArtifactKind } from "@repo/app/documents/components/feed-sidebar/sources/activity-card";
import { ARTIFACT_DETAIL_CONTENT_WIDTH_CLASS } from "@repo/app/shared/components/artifact-detail-shell/artifact-detail-shell";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, fn, userEvent, within } from "storybook/test";
import { ActivityBrief } from "./activity-brief";
import {
  ACTIVITY_FIXTURE_LINKS,
  ACTIVITY_FIXTURE_NOW,
  ACTIVITY_QUERY_DATA,
} from "./activity-catalog.fixtures";
import {
  DOCUMENT_EXAMPLE_ROWS,
  SESSION_EXAMPLE_ROWS,
} from "./activity-example-timelines.fixtures";

const meta = {
  title: "Composites/Artifacts/Issues/Issue Detail/Activity Brief",
  component: ActivityBrief,
  tags: ["preview", "autodocs"],
  parameters: {
    layout: "padded",
    appCore: { queryData: ACTIVITY_QUERY_DATA },
  },
  argTypes: {
    edge: { control: { type: "number", min: 1, max: 5 } },
    artifactKind: {
      control: "select",
      options: Object.values(ActivityArtifactKind),
    },
    documentType: { control: "select", options: Object.values(DocumentType) },
    onShowActivity: { action: "showActivity" },
    rows: { control: false },
    links: { control: false },
    now: { control: false },
    className: { control: false },
  },
  args: {
    rows: DOCUMENT_EXAMPLE_ROWS,
    edge: 2,
    onShowActivity: fn(),
    artifactKind: ActivityArtifactKind.Document,
    documentType: DocumentType.Feature,
    links: ACTIVITY_FIXTURE_LINKS,
    now: ACTIVITY_FIXTURE_NOW,
    className: ARTIFACT_DETAIL_CONTENT_WIDTH_CLASS,
  },
} satisfies Meta<typeof ActivityBrief>;

export default meta;
type Story = StoryObj<typeof meta>;

const SHOW_EVENTS_RE = /^Show \d+ events/;

export const Default: Story = {
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const [fold, ...more] = canvas.getAllByRole("button", {
      name: SHOW_EVENTS_RE,
    });
    await expect(more).toHaveLength(0);
    const lists = canvas.getAllByRole("list", { name: "Activity" });
    await expect(lists[0]).toHaveTextContent("created this issue");
    await expect(
      canvas.queryByRole("link", { name: "View comment" })
    ).toBeNull();
    if (fold === undefined) {
      throw new Error("no fold row");
    }
    await userEvent.click(fold);
    await expect(args.onShowActivity).toHaveBeenCalledTimes(1);
  },
};

export const Session: Story = {
  args: {
    rows: SESSION_EXAMPLE_ROWS,
    artifactKind: ActivityArtifactKind.Session,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getAllByRole("button", { name: SHOW_EVENTS_RE })
    ).toHaveLength(1);
  },
};

export const FewEvents: Story = {
  args: { rows: DOCUMENT_EXAMPLE_ROWS.slice(0, 4) },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.queryByRole("button", { name: SHOW_EVENTS_RE })
    ).toBeNull();
  },
};

export const Dark: Story = {
  globals: { theme: "dark" },
};
