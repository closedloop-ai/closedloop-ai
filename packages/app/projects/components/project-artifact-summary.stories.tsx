import { ArtifactType } from "@repo/api/src/types/artifact";
import { ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { METRIC_CARD_LABEL_TEXT_SLOT } from "@repo/design-system/components/ui/primitives/metric-card";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, within } from "storybook/test";
import { initialArtifactFilters } from "../../shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import { projectArtifactListRow } from "../lib/project-artifact-list-adapter";
import { projectArtifactReadModel } from "../lib/project-artifact-read-model";
import {
  projectStoryArtifact as artifact,
  projectStoryNow as now,
  projectStoryProject as project,
} from "./project-artifact-story-fixtures";
import {
  PROJECT_ARTIFACT_METRICS,
  ProjectArtifactSummary,
} from "./project-artifact-summary";

const model = projectArtifactReadModel({
  nodes: [{ root: artifact, children: [] }],
  externalParents: [],
});
const rows = [
  projectArtifactListRow(artifact, null, project.name, now.getTime()),
];
const branch = {
  ...artifact,
  id: "33333333-3333-4333-8333-333333333333",
  type: ArtifactType.Branch,
  subtype: null,
  name: "feat/delivery-plan",
  slug: "feat/delivery-plan",
};
const costRoute = {
  method: "POST",
  path: "/documents/costs",
  respond: () => ({
    artifacts: [{ artifactId: artifact.id, totalEstimatedCost: 0 }],
    totalEstimatedCost: 0,
    medianEstimatedCost: 0,
  }),
};

const meta = {
  title: "Composites/Your Teams/Project Detail/Project Artifact Summary",
  component: ProjectArtifactSummary,
  tags: ["stable", "autodocs"],
  parameters: {
    layout: "fullscreen",
    appCore: {
      apiRoutes: [costRoute],
      enabledFlags: [ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY],
    },
  },
  play: async ({ canvasElement }) => {
    await expect(
      Array.from(
        canvasElement.querySelectorAll(
          `[data-slot="${METRIC_CARD_LABEL_TEXT_SLOT}"]`
        ),
        (element) => element.textContent
      )
    ).toContain(PROJECT_ARTIFACT_METRICS[0].label);
  },
  args: {
    project,
    model,
    matchingArtifacts: rows,
    filterScope: undefined,
    filtersActive: false,
    listToolbar: {
      customFieldRangeColumnIds: new Set(),
      dateDimension: { present: false },
      extensionFilters: {},
      filters: initialArtifactFilters,
    },
    visibleMetricKeys: new Set(
      PROJECT_ARTIFACT_METRICS.map((metric) => metric.key)
    ),
    loading: false,
    failed: false,
  },
  argTypes: {
    loading: { control: "boolean" },
    failed: { control: "boolean" },
    project: { control: false },
    model: { control: false },
    matchingArtifacts: { control: false },
    listToolbar: { control: false },
    visibleMetricKeys: { control: false },
  },
} satisfies Meta<typeof ProjectArtifactSummary>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Loading: Story = { args: { loading: true } };
export const Empty: Story = {
  args: {
    project: { ...project, completionPopulationEmpty: true },
    model: projectArtifactReadModel(undefined),
    matchingArtifacts: [],
  },
};
export const ErrorState: Story = { name: "Error", args: { failed: true } };
export const UnknownCost: Story = {
  parameters: {
    appCore: {
      apiRoutes: [
        {
          ...costRoute,
          respond: () => ({ artifacts: [{ artifactId: artifact.id }] }),
        },
      ],
    },
  },
};
export const MixedArtifacts: Story = {
  parameters: {
    appCore: {
      apiRoutes: [
        {
          ...costRoute,
          respond: () => ({
            artifacts: [],
            coverage: {
              documentCount: 2,
              measuredDocumentCount: 2,
              unknownDocumentCount: 0,
            },
            totalEstimatedCost: 18,
          }),
        },
      ],
    },
  },
  args: {
    matchingArtifacts: [artifact, branch].map((row) =>
      projectArtifactListRow(row, null, project.name, now.getTime())
    ),
    model: projectArtifactReadModel({
      nodes: [
        { root: artifact, children: [] },
        { root: branch, children: [] },
      ],
      externalParents: [],
    }),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText("$18.00")).toBeVisible();
    await expect(await canvas.findByText("$9.00")).toBeVisible();
  },
};
// No controls: artifact-list-summary is a PostHog assignment read from the
export const FlagOff: Story = {
  parameters: { appCore: { enabledFlags: [] } },
  play: async ({ canvasElement }) => {
    await expect(
      canvasElement.querySelectorAll(
        `[data-slot="${METRIC_CARD_LABEL_TEXT_SLOT}"]`
      )
    ).toHaveLength(0);
  },
};
