import {
  DOCUMENTS_PROTOTYPE_METRICS,
  ISSUES_PROTOTYPE_METRICS,
} from "@repo/app/artifacts/components/artifact-list-model";
import { ArtifactListCountCard } from "@repo/app/documents/components/list-design/artifact-list-count-card";
import { METRIC_CARD_NO_DATA_LABEL } from "@repo/design-system/components/ui/primitives/metric-card";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";

const [documentsMetric] = DOCUMENTS_PROTOTYPE_METRICS;
const [issuesMetric] = ISSUES_PROTOTYPE_METRICS;

const meta = {
  title: "Composites/Artifacts/Documents/Documents List/Count Card",
  tags: ["preview"],
  component: ArtifactListCountCard,
  args: {
    info: documentsMetric.info,
    label: documentsMetric.label,
    loading: false,
    value: 42,
  },
  argTypes: {
    label: {
      control: "select",
      options: ["Documents", "Issues"],
      description: "The list's plural noun.",
    },
    value: {
      control: { type: "number", min: 0 },
      description:
        "Artifacts in the current view, after every filter; null when the count could not be read (the Error State story).",
    },
    loading: {
      control: "boolean",
      description: "The count is still reading: a skeleton, never a zero.",
    },
    info: { control: false, description: "The metric's own info copy." },
  },
  decorators: [
    (Story) => (
      <div className="p-4">
        <Story />
      </div>
    ),
  ],
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof ArtifactListCountCard>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Documents: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(documentsMetric.label)).toBeVisible();
    await expect(canvas.getByText("42")).toBeVisible();
  },
};

export const Loading: Story = {
  args: { loading: true, value: 0 },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(documentsMetric.label)).toBeVisible();
    await expect(canvas.queryByText("0")).not.toBeInTheDocument();
  },
};

export const ErrorState: Story = {
  args: { value: null },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(documentsMetric.label)).toBeVisible();
    await expect(canvas.getByText(METRIC_CARD_NO_DATA_LABEL)).toBeVisible();
    await expect(canvas.queryByText("0")).not.toBeInTheDocument();
  },
};

export const Issues: Story = {
  args: { info: issuesMetric.info, label: issuesMetric.label, value: 8 },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(issuesMetric.label)).toBeVisible();
    await expect(canvas.getByText("8")).toBeVisible();
  },
};

export const Dark: Story = { globals: { theme: "dark" } };
