import { ArtifactDetailShell } from "@repo/app/shared/components/artifact-detail-shell/artifact-detail-shell";
import {
  ShellHarness,
  TallShellHarness,
} from "@repo/app/shared/components/artifact-detail-shell/artifact-detail-shell.story-fixtures";
import { ArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab";
import type { Meta, StoryObj } from "@storybook/react";
import { expect, fn, within } from "storybook/test";
import {
  SESSION_ARTIFACT_ROUTE_CONFIG,
  SESSION_ARTIFACT_TAB_LABELS,
} from "./session-artifact-routing";

const meta = {
  title: "Patterns/Artifacts/Sessions/Session Detail",
  tags: ["stable"],
  component: ArtifactDetailShell<SessionTab>,
  args: {
    activeTab: ArtifactDetailTab.Sessions,
    onActiveTabChange: fn(),
    panels: {
      [ArtifactDetailTab.Sessions]: null,
      [ArtifactDetailTab.Details]: null,
      [ArtifactDetailTab.Activity]: null,
    },
    tabLabels: SESSION_ARTIFACT_TAB_LABELS,
    tabs: SESSION_ARTIFACT_ROUTE_CONFIG.tabs,
  },
  parameters: { layout: "fullscreen", controls: { disable: true } },
} satisfies Meta<typeof ArtifactDetailShell<SessionTab>>;
export default meta;
type Story = StoryObj<typeof meta>;

const COLLABORATORS_REGION = "Collaborators";

const RAIL_TABS = [ArtifactDetailTab.Sessions] as const;

export const Default: Story = {
  render: () => (
    <ShellHarness
      headerActionsTabs={SESSION_ARTIFACT_ROUTE_CONFIG.tabs}
      headerEndLabel={COLLABORATORS_REGION}
      initialTab={ArtifactDetailTab.Sessions}
      layoutOnly
      pageHeader
      railTabs={RAIL_TABS}
      tabLabels={SESSION_ARTIFACT_TAB_LABELS}
      tabs={SESSION_ARTIFACT_ROUTE_CONFIG.tabs}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getAllByRole("tab").map((tab) => tab.textContent)
    ).toEqual(["Session", "Details", "Activity"]);
    await expect(
      canvas.queryByRole("tab", { name: "Artifact" })
    ).not.toBeInTheDocument();
    await expect(canvas.getByTestId("panel-sessions")).toBeVisible();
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
      headerActionsTabs={SESSION_ARTIFACT_ROUTE_CONFIG.tabs}
      headerEndLabel={COLLABORATORS_REGION}
      initialTab={ArtifactDetailTab.Details}
      layoutOnly
      pageHeader
      railTabs={RAIL_TABS}
      tabLabels={SESSION_ARTIFACT_TAB_LABELS}
      tabs={SESSION_ARTIFACT_ROUTE_CONFIG.tabs}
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

export const ActivityTab: Story = {
  render: () => (
    <ShellHarness
      headerActionsTabs={SESSION_ARTIFACT_ROUTE_CONFIG.tabs}
      headerEndLabel={COLLABORATORS_REGION}
      initialTab={ArtifactDetailTab.Activity}
      layoutOnly
      pageHeader
      railTabs={RAIL_TABS}
      tabLabels={SESSION_ARTIFACT_TAB_LABELS}
      tabs={SESSION_ARTIFACT_ROUTE_CONFIG.tabs}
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

export const InvalidTabFallsBack: Story = {
  render: () => (
    <ShellHarness
      headerActionsTabs={SESSION_ARTIFACT_ROUTE_CONFIG.tabs}
      headerEndLabel={COLLABORATORS_REGION}
      initialTab={ArtifactDetailTab.Artifact}
      layoutOnly
      pageHeader
      railTabs={RAIL_TABS}
      tabLabels={SESSION_ARTIFACT_TAB_LABELS}
      tabs={SESSION_ARTIFACT_ROUTE_CONFIG.tabs}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("tab", { name: "Session", selected: true })
    ).toBeInTheDocument();
    await expect(canvas.getByTestId("panel-sessions")).toBeVisible();
  },
};

export const Narrow: Story = {
  render: () => (
    <ShellHarness
      initialTab={ArtifactDetailTab.Sessions}
      longHeaderActions
      tabLabels={SESSION_ARTIFACT_TAB_LABELS}
      tabs={SESSION_ARTIFACT_ROUTE_CONFIG.tabs}
    />
  ),
};

export const ColdActivityDeepLink: Story = {
  render: () => (
    <ShellHarness
      headerActionsTabs={SESSION_ARTIFACT_ROUTE_CONFIG.tabs}
      headerEndLabel={COLLABORATORS_REGION}
      initialTab={ArtifactDetailTab.Activity}
      layoutOnly
      pageHeader
      railTabs={RAIL_TABS}
      tabLabels={SESSION_ARTIFACT_TAB_LABELS}
      tabs={SESSION_ARTIFACT_ROUTE_CONFIG.tabs}
    />
  ),
};

export const ColdActivityBelowFold: Story = {
  render: () => (
    <TallShellHarness
      headerActionsTabs={SESSION_ARTIFACT_ROUTE_CONFIG.tabs}
      headerEndLabel={COLLABORATORS_REGION}
      initialTab={ArtifactDetailTab.Activity}
      layoutOnly
      pageHeader
      railTabs={RAIL_TABS}
      tabLabels={SESSION_ARTIFACT_TAB_LABELS}
      tabs={SESSION_ARTIFACT_ROUTE_CONFIG.tabs}
    />
  ),
};

export const Dark: Story = {
  render: () => (
    <ShellHarness
      headerActionsTabs={SESSION_ARTIFACT_ROUTE_CONFIG.tabs}
      headerEndLabel={COLLABORATORS_REGION}
      initialTab={ArtifactDetailTab.Sessions}
      layoutOnly
      pageHeader
      railTabs={RAIL_TABS}
      tabLabels={SESSION_ARTIFACT_TAB_LABELS}
      tabs={SESSION_ARTIFACT_ROUTE_CONFIG.tabs}
    />
  ),
  globals: { theme: "dark" },
};

type SessionTab = (typeof SESSION_ARTIFACT_ROUTE_CONFIG.tabs)[number];
