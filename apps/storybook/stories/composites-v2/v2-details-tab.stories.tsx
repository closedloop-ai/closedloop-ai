import { DETAILS_DESIGN_HOST } from "@repo/app/documents/components/details-design/details-design-preview-host";
import { DetailsAvailability } from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-design-model";
import {
  SESSION_DETAILS_TAB_CODEX_FIXTURE,
  sessionDetailsTabConfig,
} from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-tab-fixtures";
import { forDetailsTabViewer } from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-tab-model";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";
import { DetailsTabFrame, detailsTabFixtureConfig } from "./v2-details-tab";

const meta = {
  title: "Composites/Shared/Artifact Detail/Details Tab",
  tags: ["stable"],
  parameters: {
    layout: "fullscreen",
    controls: { disable: true },
  },
} satisfies Meta;
export default meta;
type Story = StoryObj<typeof meta>;

const VERSION_HISTORY = /version history/i;
const EDIT_NAME = /^Edit name/;

function groupHeadings(canvasElement: HTMLElement) {
  return within(canvasElement)
    .getAllByRole("heading", { level: 2 })
    .map((heading) => heading.textContent?.trim());
}

export const Session: Story = {
  render: () => <DetailsTabFrame config={detailsTabFixtureConfig("session")} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(groupHeadings(canvasElement)).toEqual([
      "Artifact details",
      "Session details",
      "Custom fields",
      "Associated artifacts",
    ]);
    await expect(
      canvas.queryByRole("group", { name: "Lines changed" })
    ).toBeNull();
    await expect(
      canvas.getByRole("heading", {
        level: 3,
        name: "Branches & pull requests",
      })
    ).toBeVisible();
    await expect(canvasElement.querySelector(".lucide-pencil")).toBeNull();
    await expect(canvas.getByRole("group", { name: "Parents" })).toBeVisible();
    await expect(canvas.queryByText(VERSION_HISTORY)).toBeNull();
  },
};

export const NoPermission: Story = {
  render: () => (
    <DetailsTabFrame
      config={forDetailsTabViewer(
        detailsTabFixtureConfig("document"),
        DetailsAvailability.NoPermission
      )}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByRole("button", { name: EDIT_NAME })).toBeNull();
  },
};

export const SessionCodex: Story = {
  name: "Session (Codex)",
  render: () => (
    <DetailsTabFrame
      config={sessionDetailsTabConfig(
        DETAILS_DESIGN_HOST,
        SESSION_DETAILS_TAB_CODEX_FIXTURE
      )}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(groupHeadings(canvasElement)).not.toContain("Codex runtime");
    await expect(
      canvas.getByRole("group", { name: "Rate limit (weekly)" })
    ).toBeVisible();
    await expect(
      canvas.queryByRole("group", { name: "Cache write TTL" })
    ).toBeNull();
  },
};

export const Branch: Story = {
  render: () => <DetailsTabFrame config={detailsTabFixtureConfig("branch")} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(groupHeadings(canvasElement)).toEqual([
      "Artifact details",
      "Branch details",
      "Associated artifacts",
    ]);
    const pullRequest = canvas.getByRole("group", { name: "Pull request" });
    await expect(within(pullRequest).getByText("In review")).toBeVisible();
  },
};

export const Document: Story = {
  render: () => (
    <DetailsTabFrame config={detailsTabFixtureConfig("document")} />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(groupHeadings(canvasElement)).toEqual([
      "Artifact details",
      "Document details",
      "Custom fields",
      "Associated artifacts",
    ]);
    await expect(
      canvas.getByRole("group", { name: "Current version" })
    ).toBeVisible();
    await expect(
      canvas.queryByRole("group", { name: "Repositories" })
    ).toBeNull();
  },
};

export const Issue: Story = {
  render: () => <DetailsTabFrame config={detailsTabFixtureConfig("issue")} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(groupHeadings(canvasElement)).toEqual([
      "Artifact details",
      "Issue details",
      "Custom fields",
      "Associated artifacts",
    ]);
    for (const name of [
      "Issue status",
      "Closed reason",
      "Parent issue",
      "Sub-issues",
      "Linked branch",
      "External links",
    ]) {
      await expect(canvas.getByRole("group", { name })).toBeVisible();
    }
    await expect(canvas.getByRole("group", { name: "Owner" })).toBeVisible();
    await expect(canvas.queryByRole("group", { name: "Assignee" })).toBeNull();
  },
};

export const Narrow: Story = {
  render: () => (
    <div className="max-w-[390px] border-r">
      <DetailsTabFrame config={detailsTabFixtureConfig("session")} />
    </div>
  ),
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

export const Dark: Story = {
  render: () => <DetailsTabFrame config={detailsTabFixtureConfig("session")} />,
  globals: { theme: "dark" },
};
