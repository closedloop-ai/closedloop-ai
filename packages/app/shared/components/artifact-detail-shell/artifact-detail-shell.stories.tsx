import type { SharedArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab";
import {
  ARTIFACT_DETAIL_TABS,
  ArtifactDetailTab,
} from "@repo/app/shared/lib/artifact-detail-tab";
import type { Meta, StoryObj } from "@storybook/react";
import { useArgs } from "storybook/preview-api";
import { expect, fn, userEvent, within } from "storybook/test";
import { ArtifactDetailShell } from "./artifact-detail-shell";
import {
  ACTIVITY_STATES,
  ActivityStateArg,
  IDENTITY_FIXTURE_SUBTITLE,
  LONG_PANEL_ROWS,
  ShellHarness,
} from "./artifact-detail-shell.story-fixtures";

type StoryArgs = React.ComponentProps<
  typeof ArtifactDetailShell<SharedArtifactDetailTab>
> & { activityState: ActivityStateArg };

const meta = {
  title: "Patterns/Shared/Artifact Detail",
  component: ArtifactDetailShell<SharedArtifactDetailTab>,
  tags: ["stable", "autodocs"],
  parameters: { layout: "fullscreen", controls: { expanded: true } },
  argTypes: {
    activeTab: {
      control: "inline-radio",
      options: ARTIFACT_DETAIL_TABS,
      table: { category: "Navigation" },
    },
    tabs: {
      control: "check",
      options: ARTIFACT_DETAIL_TABS,
      table: { category: "Navigation" },
    },
    headerActionsTabs: {
      control: "check",
      options: ARTIFACT_DETAIL_TABS,
      table: { category: "Header" },
    },
    activityState: {
      control: "select",
      options: Object.values(ActivityStateArg),
      table: { category: "States" },
    },
    onActiveTabChange: {
      action: "activeTabChange",
      table: { category: "Navigation" },
    },
    onActivePanelReady: { control: false, table: { category: "Navigation" } },
    comments: { control: false, table: { category: "Comments" } },
    headerActions: { control: false, table: { category: "Header" } },
    headerEnd: { control: false, table: { category: "Header" } },
    headerEyebrow: { control: false, table: { category: "Header" } },
    headerSubtitle: { control: false, table: { category: "Header" } },
    headerTitle: { control: false, table: { category: "Header" } },
    headerTitleAdornment: { control: false, table: { category: "Header" } },
    panels: { control: false, table: { category: "Content" } },
    tabListLabel: { control: false, table: { category: "Navigation" } },
    tabStates: { control: false, table: { category: "States" } },
  },
  args: {
    activeTab: ArtifactDetailTab.Artifact,
    activityState: ActivityStateArg.None,
    headerActionsTabs: [ArtifactDetailTab.Artifact],
    onActiveTabChange: fn(),
    panels: { activity: null, artifact: null, details: null, sessions: null },
    tabs: [...ARTIFACT_DETAIL_TABS],
  },
} satisfies Meta<StoryArgs>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: () => {
    const [args, updateArgs] = useArgs<StoryArgs>();
    return (
      <ShellHarness
        activeTab={args.activeTab}
        activityState={args.activityState}
        headerActionsTabs={args.headerActionsTabs}
        layoutOnly
        onActiveTabChange={(tab) => {
          updateArgs({ activeTab: tab });
          args.onActiveTabChange(tab);
        }}
        tabs={args.tabs}
      />
    );
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("tablist", { name: "Artifact detail sections" })
    ).toBeInTheDocument();
    await expect(
      canvas.getByRole("tab", { name: "Artifact", selected: true })
    ).toBeInTheDocument();
    await expect(canvas.getByTestId("panel-artifact")).toBeVisible();
    await expect(canvas.getByTestId("header-actions")).toBeVisible();
    await expect(canvas.getByTestId("header-end")).toBeVisible();
    await expect(canvas.getByTestId("rail-content")).toBeVisible();
  },
};

export const ErrorNotice: Story = {
  parameters: { controls: { disable: true } },
  render: () => (
    <ShellHarness
      activityState={ActivityStateArg.Error}
      initialTab={ArtifactDetailTab.Activity}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("alert")).toHaveTextContent(
      ACTIVITY_STATES[ActivityStateArg.Error].title
    );
    await expect(canvas.getByTestId("panel-activity")).toBeVisible();
  },
};

export const StaleNotice: Story = {
  parameters: { controls: { disable: true } },
  render: () => (
    <ShellHarness
      activityState={ActivityStateArg.Stale}
      initialTab={ArtifactDetailTab.Activity}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByText(ACTIVITY_STATES[ActivityStateArg.Stale].title)
    ).toBeVisible();
    await expect(canvas.getByTestId("panel-activity")).toBeVisible();
    await expect(canvas.getByRole("button", { name: "Retry" })).toBeVisible();
  },
};

export const PartialNotice: Story = {
  parameters: { controls: { disable: true } },
  render: () => (
    <ShellHarness
      activityState={ActivityStateArg.Partial}
      initialTab={ArtifactDetailTab.Activity}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByText(ACTIVITY_STATES[ActivityStateArg.Partial].title)
    ).toBeVisible();
    await expect(canvas.getByTestId("panel-activity")).toBeVisible();
  },
};

export const ActivityUnsupported: Story = {
  parameters: { controls: { disable: true } },
  render: () => <ShellHarness activityState={ActivityStateArg.Unsupported} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("tab", { name: "Activity" }));
    await expect(
      canvas.getByText(ACTIVITY_STATES[ActivityStateArg.Unsupported].title)
    ).toBeVisible();
    await expect(
      canvas.queryByTestId("panel-activity")
    ).not.toBeInTheDocument();
  },
};

export const DarkTheme: Story = {
  ...Default,
  globals: { theme: "dark" },
};

export const HeaderActionsOnConfiguredTabs: Story = {
  parameters: { controls: { disable: true } },
  render: () => (
    <ShellHarness
      headerActionsTabs={[
        ArtifactDetailTab.Artifact,
        ArtifactDetailTab.Sessions,
      ]}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByRole("button", { name: "Refresh" })).toBeVisible();
    await userEvent.click(canvas.getByRole("tab", { name: "Details" }));
    await expect(
      canvas.queryByRole("button", { name: "Refresh" })
    ).not.toBeInTheDocument();
    await expect(canvas.getByTestId("header-end")).toBeVisible();
    await userEvent.click(canvas.getByRole("tab", { name: "Sessions" }));
    await expect(canvas.getByRole("button", { name: "Refresh" })).toBeVisible();
  },
};

export const CommentsMountPointPerTab: Story = {
  parameters: { controls: { disable: true } },
  render: () => <ShellHarness />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByTestId("rail-content")).toBeVisible();
    await userEvent.click(canvas.getByRole("tab", { name: "Details" }));
    await expect(canvas.queryByTestId("rail-content")).not.toBeInTheDocument();
    await userEvent.click(canvas.getByRole("tab", { name: "Sessions" }));
    await expect(canvas.getByTestId("rail-content")).toBeVisible();
  },
};

export const KeepsVisitedTabState: Story = {
  parameters: { controls: { disable: true } },
  render: () => <ShellHarness keepMountedTabs={[ArtifactDetailTab.Sessions]} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("tab", { name: "Sessions" }));
    await userEvent.type(
      canvas.getByRole("textbox", { name: "Sessions note" }),
      "keep me"
    );
    await userEvent.click(canvas.getByRole("tab", { name: "Details" }));
    await expect(canvas.getByTestId("panel-sessions")).not.toBeVisible();
    await userEvent.click(canvas.getByRole("tab", { name: "Sessions" }));
    await expect(
      canvas.getByRole("textbox", { name: "Sessions note" })
    ).toHaveValue("keep me");
  },
};

export const KeyboardTabNavigation: Story = {
  parameters: { controls: { disable: true } },
  render: () => <ShellHarness />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    canvas.getByRole("tab", { name: "Artifact" }).focus();
    await userEvent.keyboard("{ArrowRight}");
    const sessionsTab = canvas.getByRole("tab", {
      name: "Sessions",
      selected: true,
    });
    await expect(sessionsTab).toHaveFocus();
    await expect(canvas.getByTestId("panel-sessions")).toBeVisible();
  },
};

export const UnmountsInactiveTabByDefault: Story = {
  parameters: { controls: { disable: true } },
  render: () => <ShellHarness />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("tab", { name: "Sessions" }));
    await userEvent.click(canvas.getByRole("tab", { name: "Details" }));
    await expect(canvas.queryByTestId("panel-sessions")).toBeNull();
  },
};

export const LongHeaderActionsNarrow: Story = {
  parameters: { controls: { disable: true } },
  globals: { viewport: { value: "390-844" } },
  render: () => <ShellHarness longHeaderActions />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    for (const name of ["Refresh", "Copy ID", "Copy URL"]) {
      await expect(canvas.getByRole("button", { name })).toBeVisible();
    }
    await expect(canvas.getByTestId("header-end")).toBeVisible();
  },
};

export const FocusVisibleOnSelectedTab: Story = {
  parameters: { controls: { disable: true } },
  render: () => (
    <div className="flex flex-col">
      <button
        className="m-2 self-start rounded border px-2 py-1 text-sm"
        type="button"
      >
        Before the shell
      </button>
      <ShellHarness />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    canvas.getByRole("button", { name: "Before the shell" }).focus();
    await userEvent.tab();
    const selected = canvas.getByRole("tab", {
      name: "Artifact",
      selected: true,
    });
    await expect(selected).toHaveFocus();
    await expect(
      canvas.getByRole("tab", { name: "Details", selected: false })
    ).not.toHaveFocus();
  },
};

export const FocusVisibleOnSelectedTabDark: Story = {
  ...FocusVisibleOnSelectedTab,
  globals: { theme: "dark" },
};

export const Narrow: Story = {
  parameters: { controls: { disable: true } },
  globals: { viewport: { value: "390-844" } },
  render: () => <ShellHarness />,
};

export const NarrowDark: Story = {
  ...Narrow,
  globals: { theme: "dark", viewport: { value: "390-844" } },
};

export const RailClosed: Story = {
  parameters: { controls: { disable: true } },
  render: () => <ShellHarness railOpen={false} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.queryByTestId("rail-content")).not.toBeInTheDocument();
    await expect(canvas.getByTestId("panel-artifact")).toBeVisible();
  },
};

export const LongPanelScrolls: Story = {
  parameters: { controls: { disable: true } },
  render: () => <ShellHarness longPanel />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByText(LONG_PANEL_ROWS[0] ?? "")
    ).toBeInTheDocument();
    await expect(
      canvas.getByText(LONG_PANEL_ROWS.at(-1) ?? "")
    ).toBeInTheDocument();
  },
};

export const ColdActivityDeepLink: Story = {
  parameters: { controls: { disable: true } },
  render: () => <ShellHarness initialTab={ArtifactDetailTab.Activity} />,
};

export const IdentitySlots: Story = {
  parameters: { controls: { disable: true } },
  render: () => <ShellHarness identity />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByTestId("identity-eyebrow")).toBeVisible();
    await expect(canvas.getByText("Component name")).toBeVisible();
    await expect(canvas.getByTestId("identity-adornment")).toBeVisible();
    await expect(canvas.getByText(IDENTITY_FIXTURE_SUBTITLE)).toHaveAttribute(
      "title",
      IDENTITY_FIXTURE_SUBTITLE
    );
    await userEvent.click(canvas.getByRole("tab", { name: "Details" }));
    await expect(canvas.getByText("Component name")).toBeVisible();
  },
};
