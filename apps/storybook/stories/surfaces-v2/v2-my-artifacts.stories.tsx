import {
  MyArtifactsDesign,
  type MyArtifactsDesignProps,
  MyArtifactsView,
} from "@repo/app/my-tasks/components/my-artifacts-design/my-artifacts-design";
import { allSeenAssignments } from "@repo/app/my-tasks/components/my-artifacts-design/my-artifacts-design-fixtures";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, fireEvent, userEvent, waitFor, within } from "storybook/test";
import { MyArtifactsLivePage } from "./my-artifacts-live-page";

const MY_ARTIFACTS_NAV = /^My Artifacts\s*3$/;
const MY_ARTIFACTS_NAV_ONE = /^My Artifacts\s*1$/;
const NEW_ROW = '[data-new-assignment="true"]';
const MARK_SEEN = /^Mark seen$/;

const meta = {
  title: "Surfaces/Labs/My Artifacts",
  component: MyArtifactsDesign,
  tags: ["experimental"],
  render: (args) => <MyArtifactsLivePage {...args} />,
  args: { initialView: MyArtifactsView.All },
  argTypes: {
    initialView: {
      control: "inline-radio",
      options: ["all", "new-assignments"],
    },
    artifacts: { table: { disable: true } },
    assignments: { table: { disable: true } },
    onNewCountChange: { table: { disable: true } },
  },
  parameters: { layout: "fullscreen" },
} satisfies Meta<MyArtifactsDesignProps>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole("link", { name: MY_ARTIFACTS_NAV })
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(canvasElement.querySelectorAll(NEW_ROW)).toHaveLength(3)
    );
  },
};

/**
 * The user owns nothing yet. The empty state shows My Artifacts' sidebar icon,
 * CopyCheck, not the Layers icon of Project Details' artifacts (ISS-14495).
 */
export const Empty: Story = {
  args: { artifacts: [] },
  play: async ({ canvasElement }) => {
    const title = await within(canvasElement).findByText("No artifacts yet");
    const empty = title.closest('[data-slot="empty-state"]');
    await expect(empty?.querySelector("svg.lucide-copy-check")).toBeTruthy();
    await expect(empty?.querySelector("svg.lucide-layers-2")).toBeNull();
  },
};

export const NoResults: Story = {
  name: "No Results",
  args: {
    assignments: allSeenAssignments,
    initialView: MyArtifactsView.NewAssignments,
  },
};

export const NewAssignments: Story = {
  name: "New Assignments",
  args: { initialView: MyArtifactsView.NewAssignments },
};

export const MarkSeen: Story = {
  name: "Mark Seen",
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(() =>
      expect(canvasElement.querySelectorAll(NEW_ROW)).toHaveLength(3)
    );
    fireEvent.click(updatedCell(canvasElement, "artifact-1"));
    fireEvent.click(updatedCell(canvasElement, "artifact-5"), {
      ctrlKey: true,
    });
    await userEvent.click(
      await canvas.findByRole("button", { name: MARK_SEEN })
    );
    await expect(
      await canvas.findByRole("link", { name: MY_ARTIFACTS_NAV_ONE })
    ).toBeInTheDocument();
    await expect(canvasElement.querySelectorAll(NEW_ROW)).toHaveLength(1);
  },
};

function updatedCell(canvasElement: HTMLElement, rowId: string): HTMLElement {
  const cell = canvasElement.querySelector<HTMLElement>(
    `[data-grid-row-id="${rowId}"] [data-column-id="updated"]`
  );
  if (!cell) {
    throw new Error(`row ${rowId} not rendered`);
  }
  return cell;
}
