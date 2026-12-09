import { ArtifactDetailShell } from "@repo/app/shared/components/artifact-detail-shell/artifact-detail-shell";
import {
  ShellHarness,
  TallShellHarness,
} from "@repo/app/shared/components/artifact-detail-shell/artifact-detail-shell.story-fixtures";
import type { SharedArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab";
import { ArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, fn, within } from "storybook/test";
import { BRANCH_ARTIFACT_ROUTE_CONFIG } from "./branch-artifact-routing";

const meta = {
  title: "Patterns/Artifacts/Branches/Branch Detail",
  tags: ["stable"],
  component: ArtifactDetailShell<SharedArtifactDetailTab>,
  args: {
    activeTab: ArtifactDetailTab.Artifact,
    onActiveTabChange: fn(),
    panels: {
      [ArtifactDetailTab.Artifact]: null,
      [ArtifactDetailTab.Details]: null,
      [ArtifactDetailTab.Sessions]: null,
      [ArtifactDetailTab.Activity]: null,
    },
    tabs: BRANCH_ARTIFACT_ROUTE_CONFIG.tabs,
  },
  parameters: { layout: "fullscreen", controls: { disable: true } },
} satisfies Meta<typeof ArtifactDetailShell<SharedArtifactDetailTab>>;
export default meta;
type Story = StoryObj<typeof meta>;

const COLLABORATORS_REGION = "Collaborators";
const NO_HEADER_ACTIONS: readonly SharedArtifactDetailTab[] = [];

const RAIL_TABS = [
  ArtifactDetailTab.Artifact,
  ArtifactDetailTab.Sessions,
] as const;

export const Default: Story = {
  render: () => (
    <ShellHarness
      headerActionsTabs={NO_HEADER_ACTIONS}
      headerEndLabel={COLLABORATORS_REGION}
      layoutOnly
      pageHeader
      railTabs={RAIL_TABS}
      tabs={BRANCH_ARTIFACT_ROUTE_CONFIG.tabs}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getAllByRole("tab").map((tab) => tab.textContent)
    ).toEqual(["Artifact", "Sessions", "Details", "Activity"]);
    await expect(canvas.getByTestId("panel-artifact")).toBeVisible();
    await expect(canvas.getByTestId("rail-content")).toBeVisible();
    await expect(canvas.getByTestId("page-header-breadcrumbs")).toBeVisible();
    await expect(
      canvas.getByTestId("page-header-comments-toggle")
    ).toBeVisible();
    await expect(canvas.getByTestId("header-end")).toHaveTextContent(
      COLLABORATORS_REGION
    );
  },
};

export const DetailsTab: Story = {
  render: () => (
    <ShellHarness
      headerActionsTabs={NO_HEADER_ACTIONS}
      headerEndLabel={COLLABORATORS_REGION}
      initialTab={ArtifactDetailTab.Details}
      layoutOnly
      pageHeader
      railTabs={RAIL_TABS}
      tabs={BRANCH_ARTIFACT_ROUTE_CONFIG.tabs}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("tab", { name: "Details", selected: true })
    ).toBeInTheDocument();
    await expect(canvas.getByTestId("panel-details")).toBeVisible();
    await expect(canvas.queryByTestId("rail-content")).toBeNull();
    await expect(
      canvas.queryByTestId("page-header-comments-toggle")
    ).toBeNull();
  },
};

export const SessionsTab: Story = {
  render: () => (
    <ShellHarness
      headerActionsTabs={NO_HEADER_ACTIONS}
      headerEndLabel={COLLABORATORS_REGION}
      initialTab={ArtifactDetailTab.Sessions}
      layoutOnly
      pageHeader
      railTabs={RAIL_TABS}
      tabs={BRANCH_ARTIFACT_ROUTE_CONFIG.tabs}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("tab", { name: "Sessions", selected: true })
    ).toBeInTheDocument();
    await expect(canvas.getByTestId("panel-sessions")).toBeVisible();
  },
};

export const ActivityTab: Story = {
  render: () => (
    <ShellHarness
      headerActionsTabs={NO_HEADER_ACTIONS}
      headerEndLabel={COLLABORATORS_REGION}
      initialTab={ArtifactDetailTab.Activity}
      layoutOnly
      pageHeader
      railTabs={RAIL_TABS}
      tabs={BRANCH_ARTIFACT_ROUTE_CONFIG.tabs}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("tab", { name: "Activity", selected: true })
    ).toBeInTheDocument();
    await expect(canvas.getByTestId("panel-activity")).toBeVisible();
    await expect(canvas.queryByTestId("rail-content")).toBeNull();
  },
};

export const Narrow: Story = {
  render: () => (
    <ShellHarness longHeaderActions tabs={BRANCH_ARTIFACT_ROUTE_CONFIG.tabs} />
  ),
};

export const ColdActivityDeepLink: Story = {
  render: () => (
    <ShellHarness
      headerActionsTabs={NO_HEADER_ACTIONS}
      headerEndLabel={COLLABORATORS_REGION}
      initialTab={ArtifactDetailTab.Activity}
      layoutOnly
      pageHeader
      railTabs={RAIL_TABS}
      tabs={BRANCH_ARTIFACT_ROUTE_CONFIG.tabs}
    />
  ),
};

export const ColdActivityBelowFold: Story = {
  render: () => (
    <TallShellHarness
      headerActionsTabs={NO_HEADER_ACTIONS}
      headerEndLabel={COLLABORATORS_REGION}
      initialTab={ArtifactDetailTab.Activity}
      layoutOnly
      pageHeader
      railTabs={RAIL_TABS}
      tabs={BRANCH_ARTIFACT_ROUTE_CONFIG.tabs}
    />
  ),
};

export const Dark: Story = {
  render: () => (
    <ShellHarness
      headerActionsTabs={NO_HEADER_ACTIONS}
      headerEndLabel={COLLABORATORS_REGION}
      layoutOnly
      pageHeader
      railTabs={RAIL_TABS}
      tabs={BRANCH_ARTIFACT_ROUTE_CONFIG.tabs}
    />
  ),
  globals: { theme: "dark" },
};
