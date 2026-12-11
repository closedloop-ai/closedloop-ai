import {
  GRID_TABLE_METRIC_BAND_TEST_ID,
  GRID_TABLE_PAGINATION_BAND_TEST_ID,
  GRID_TABLE_SCROLL_BAND_TEST_ID,
} from "@repo/design-system/components/ui/grid-table-list-surface";
import type { StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";
import { narrowStoryViewport } from "../surfaces-v2/live-route";
import { ArtifactListLayout } from "./artifact-list-layout";

type ListPatternStory = StoryObj;

export const artifactListPatternMeta = {
  render: () => <ArtifactListLayout />,
  parameters: { layout: "fullscreen", controls: { disable: true } },
};

export const artifactListDefault: ListPatternStory = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByTestId("toolbar-region-expanded")).toBeVisible();
    await expect(canvas.getByTestId("rows-region-expanded")).toBeVisible();
    await expect(canvas.queryByTestId("rows-region-compact")).toBeNull();
    await expect(canvas.getByTestId("page-header")).toBeVisible();
    await expect(
      canvas.getByTestId(GRID_TABLE_METRIC_BAND_TEST_ID)
    ).toContainElement(canvas.getByTestId("summary-region"));
    await expect(
      canvas.getByTestId(GRID_TABLE_SCROLL_BAND_TEST_ID)
    ).toBeInTheDocument();
    await expect(
      canvas.getByTestId(GRID_TABLE_PAGINATION_BAND_TEST_ID)
    ).toContainElement(canvas.getByTestId("pagination-region"));
  },
};

export const artifactListNarrow: ListPatternStory = {
  beforeEach: narrowStoryViewport,
  globals: { viewport: { value: "390-844" } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByTestId("toolbar-region-compact")
    ).toBeVisible();
    await expect(canvas.getByTestId("rows-region-compact")).toBeVisible();
    await expect(canvas.queryByTestId("rows-region-expanded")).toBeNull();
  },
};

export const artifactListDark: ListPatternStory = {
  globals: { theme: "dark" },
};
