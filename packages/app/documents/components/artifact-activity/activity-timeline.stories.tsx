import { ARTIFACT_STATUS_DETAIL } from "@repo/api/src/types/artifact-status";
import { ARTIFACT_STATUS_DETAIL_LABELS } from "@repo/api/src/types/artifact-status-display";
import { DocumentType } from "@repo/api/src/types/document";
import { ActivityArtifactKind } from "@repo/app/documents/components/feed-sidebar/sources/activity-card";
import { ARTIFACT_DETAIL_CONTENT_WIDTH_CLASS } from "@repo/app/shared/components/artifact-detail-shell/artifact-detail-shell";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, fn, userEvent, within } from "storybook/test";
import {
  ACTIVITY_FIXTURE_LINKS,
  ACTIVITY_FIXTURE_NOW,
  ACTIVITY_QUERY_DATA,
  activityQueryDataWithPhotos,
  EMILY,
  JAKE,
  newestFirst,
  RYAN,
} from "./activity-catalog.fixtures";
import {
  BRANCH_EXAMPLE_ROWS,
  DOCUMENT_EXAMPLE_ROWS,
  SESSION_EXAMPLE_ROWS,
  SINGLE_ACTOR_ROWS,
  SYSTEM_AND_AGENT_ROWS,
} from "./activity-example-timelines.fixtures";
import { ActivityTimeline } from "./activity-timeline";

const meta = {
  title: "Composites/Shared/Activity/Activity Timeline",
  component: ActivityTimeline,
  tags: ["stable", "autodocs"],
  parameters: {
    layout: "padded",
    appCore: { queryData: ACTIVITY_QUERY_DATA },
  },
  argTypes: {
    loading: { control: "boolean" },
    error: { control: "boolean" },
    hasMore: { control: "boolean" },
    loadingMore: { control: "boolean" },
    loadMoreError: { control: "boolean" },
    onRetry: { action: "retry" },
    onLoadMore: { action: "loadMore" },
    artifactKind: {
      control: "select",
      options: Object.values(ActivityArtifactKind),
    },
    documentType: { control: "select", options: Object.values(DocumentType) },
    rows: { control: false },
    links: { control: false },
    now: { control: false },
    className: { control: false },
  },
  args: {
    rows: newestFirst(DOCUMENT_EXAMPLE_ROWS),
    loading: false,
    error: false,
    hasMore: false,
    loadingMore: false,
    loadMoreError: false,
    onRetry: fn(),
    onLoadMore: fn(),
    artifactKind: ActivityArtifactKind.Document,
    documentType: DocumentType.Feature,
    links: ACTIVITY_FIXTURE_LINKS,
    now: ACTIVITY_FIXTURE_NOW,
    className: ARTIFACT_DETAIL_CONTENT_WIDTH_CLASS,
  },
} satisfies Meta<typeof ActivityTimeline>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Document: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const list = canvas.getByRole("list", { name: "Activity" });
    const rows = within(list).getAllByRole("listitem");
    await expect(rows).toHaveLength(DOCUMENT_EXAMPLE_ROWS.length);
    await expect(rows[0]).toHaveTextContent("reassigned from Jake Morrison");
    await expect(rows.at(-1)).toHaveTextContent("created this issue");
    await expect(canvas.getAllByText("API", { exact: true })).toHaveLength(1);
    await expect(list.querySelectorAll("svg.lucide-bot")).toHaveLength(1);
    await expect(list.querySelectorAll("svg.lucide-cog")).toHaveLength(2);
    await expect(
      canvas.getAllByRole("link", { name: "View comment" })
    ).toHaveLength(2);
  },
};

export const Loading: Story = {
  args: { loading: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("status", { name: "Loading activity" })
    ).toHaveAttribute("aria-busy", "true");
  },
};

export const LoadingMore: Story = {
  name: "Loading More",
  args: {
    rows: newestFirst(SESSION_EXAMPLE_ROWS),
    artifactKind: ActivityArtifactKind.Session,
    hasMore: true,
    loadingMore: true,
  },
};

export const Empty: Story = {
  args: { rows: [] },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("No activity yet")).toBeVisible();
    await expect(
      canvas.getByText("Edits and comments on this artifact will appear here.")
    ).toBeVisible();
    await expect(canvas.queryByRole("list")).toBeNull();
  },
};

export const ErrorState: Story = {
  name: "Error",
  args: { error: true },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Couldn't load activity")).toBeVisible();
    await expect(canvas.queryByText("No activity yet")).toBeNull();
    await userEvent.click(canvas.getByRole("button", { name: "Retry" }));
    await expect(args.onRetry).toHaveBeenCalledTimes(1);
  },
};

export const HasMore: Story = {
  name: "Has More",
  args: {
    rows: newestFirst(SESSION_EXAMPLE_ROWS),
    artifactKind: ActivityArtifactKind.Session,
    hasMore: true,
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const button = canvas.getByRole("button", { name: "Load more" });
    button.focus();
    await expect(button).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(args.onLoadMore).toHaveBeenCalledTimes(1);
  },
};

export const LoadMoreFailed: Story = {
  name: "Load More Failed",
  args: {
    rows: newestFirst(SESSION_EXAMPLE_ROWS),
    artifactKind: ActivityArtifactKind.Session,
    hasMore: true,
    loadMoreError: true,
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Couldn't load more activity")).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Retry" }));
    await expect(args.onLoadMore).toHaveBeenCalledTimes(1);
  },
};

export const SingleActorRepeating: Story = {
  name: "Single Actor Repeating",
  args: { rows: newestFirst(SINGLE_ACTOR_ROWS) },
};

export const Session: Story = {
  args: {
    rows: newestFirst(SESSION_EXAMPLE_ROWS),
    artifactKind: ActivityArtifactKind.Session,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const list = canvas.getByRole("list", { name: "Activity" });
    await expect(within(list).getAllByRole("listitem")).toHaveLength(
      SESSION_EXAMPLE_ROWS.length
    );
    await expect(
      canvas.getAllByText(
        ARTIFACT_STATUS_DETAIL_LABELS[ARTIFACT_STATUS_DETAIL.SessionCompleted]
      ).length
    ).toBeGreaterThan(0);
    await expect(canvas.queryByText("inactive")).toBeNull();
  },
};

export const Branch: Story = {
  args: {
    rows: newestFirst(BRANCH_EXAMPLE_ROWS),
    artifactKind: ActivityArtifactKind.Branch,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const list = canvas.getByRole("list", { name: "Activity" });
    await expect(within(list).getAllByRole("listitem")).toHaveLength(
      BRANCH_EXAMPLE_ROWS.length
    );
  },
};

export const Photos: Story = {
  parameters: {
    appCore: { queryData: activityQueryDataWithPhotos([EMILY, JAKE, RYAN]) },
  },
};

export const PhotosSession: Story = {
  name: "Photos Session",
  args: {
    rows: newestFirst(SESSION_EXAMPLE_ROWS),
    artifactKind: ActivityArtifactKind.Session,
  },
  parameters: {
    appCore: { queryData: activityQueryDataWithPhotos([EMILY, JAKE, RYAN]) },
  },
};

export const PhotosAndInitials: Story = {
  name: "Photos And Initials",
  parameters: {
    appCore: { queryData: activityQueryDataWithPhotos([EMILY, RYAN]) },
  },
};

export const PhotosAndInitialsBranch: Story = {
  name: "Photos And Initials Branch",
  args: {
    rows: newestFirst(BRANCH_EXAMPLE_ROWS),
    artifactKind: ActivityArtifactKind.Branch,
  },
  parameters: {
    appCore: { queryData: activityQueryDataWithPhotos([JAKE]) },
  },
};

export const SystemAndAgents: Story = {
  name: "System And Agents",
  args: { rows: newestFirst(SYSTEM_AND_AGENT_ROWS) },
  parameters: {
    appCore: { queryData: activityQueryDataWithPhotos([EMILY, JAKE]) },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const list = canvas.getByRole("list", { name: "Activity" });
    await expect(list.querySelectorAll("svg.lucide-bot")).toHaveLength(2);
    await expect(list.querySelectorAll("svg.lucide-cog")).toHaveLength(2);
    const runs = within(list)
      .getAllByRole("listitem")
      .filter((row) => row.textContent?.includes("started an agent run"));
    await expect(runs).toHaveLength(0);
  },
};

export const Dark: Story = {
  globals: { theme: "dark" },
};

export const Narrow: Story = {
  args: { className: "max-w-[360px]" },
  globals: { viewport: { value: "mobile1", isRotated: false } },
};
