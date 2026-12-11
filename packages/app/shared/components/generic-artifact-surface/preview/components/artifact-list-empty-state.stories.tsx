import type { Meta, StoryObj } from "@storybook/react";
import { expect, fn, within } from "storybook/test";
import {
  ArtifactListEmptyStateKind,
  noResultsDescription,
  noResultsTitle,
} from "./artifact-list-empty-copy";
import { ArtifactListEmptyState } from "./artifact-list-empty-state";

const meta = {
  title: "Composites/Shared/Artifact List/Artifact List Empty State",
  tags: ["stable"],
  component: ArtifactListEmptyState,
  parameters: { layout: "padded" },
  args: { noun: "artifacts", onRetry: fn() },
  argTypes: {
    noun: {
      control: "select",
      options: ["documents", "issues", "artifacts"],
    },
    state: {
      control: "select",
      options: [
        "first-use-empty",
        "no-results",
        "blocking-error",
        "stale-no-results",
      ],
    },
    onRetry: { control: false },
  },
} satisfies Meta<typeof ArtifactListEmptyState>;

export default meta;

type Story = StoryObj<typeof meta>;

/**
 * Project Details has no rows yet. Each list's first-use icon is the one its
 * sidebar entry shows (ISS-14495): Project Details uses the project icon.
 */
export const Default: Story = {
  args: { state: ArtifactListEmptyStateKind.FirstUseEmpty },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("No artifacts yet")).toBeVisible();
    await expect(canvas.queryByRole("button")).toBeNull();
    await expect(
      canvasElement.querySelector("svg.lucide-layers-2")
    ).not.toBeNull();
  },
};

export const NoMatches: Story = {
  args: { state: ArtifactListEmptyStateKind.NoResults },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(noResultsTitle("artifacts"))).toBeVisible();
    await expect(
      canvas.getByText(noResultsDescription("artifacts"))
    ).toBeVisible();
  },
};

export const ErrorState: Story = {
  name: "Error",
  args: { state: ArtifactListEmptyStateKind.BlockingError },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("Couldn't load artifacts")).toBeVisible();
    canvas.getByRole("button", { name: "Try again" }).click();
    await expect(args.onRetry).toHaveBeenCalledTimes(1);
  },
};

/** Documents has no rows yet: the sidebar's Documents icon. */
export const DocumentsEmpty: Story = {
  name: "Documents Empty",
  args: { noun: "documents", state: ArtifactListEmptyStateKind.FirstUseEmpty },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("No documents yet")).toBeVisible();
    await expect(
      canvasElement.querySelector("svg.lucide-file-text")
    ).not.toBeNull();
  },
};

/** Issues has no rows yet: the sidebar's Issues icon. */
export const IssuesEmpty: Story = {
  name: "Issues Empty",
  args: { noun: "issues", state: ArtifactListEmptyStateKind.FirstUseEmpty },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText("No issues yet")).toBeVisible();
    await expect(
      canvasElement.querySelector("svg.lucide-square-check")
    ).not.toBeNull();
  },
};
