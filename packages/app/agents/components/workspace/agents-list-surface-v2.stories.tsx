import {
  type AgentComponent,
  AgentComponentKind,
} from "@repo/api/src/types/agent-component";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import type { Decorator, Meta, StoryObj } from "@storybook/react";
import type { ReactNode } from "react";
import { expect, userEvent, waitFor, within } from "storybook/test";
import { LIST_TOOLBAR_SEARCH_LABEL } from "../../../shared/components/list-toolbar-copy";
import { AGENTS_SURFACE_HONESTY_FEATURE_FLAG_KEY } from "../../../shared/lib/feature-flags";
import type { AgentComponentsDataSource } from "../../data-source/agent-components-data-source";
import { AgentComponentsDataSourceProvider } from "../../data-source/provider";
import { AGENTS_REMEMBERED_VIEW } from "../../lib/agents-remembered-view";
import {
  FIXTURE_COMPONENTS,
  makeComponent,
  periodOverPeriodDataSource,
} from "./agent-component-fixtures";
import { AgentsListSurfaceV2 } from "./agents-list-surface-v2";

const meta = {
  title: "Composites v1.0/Agents/Workspace/Agents List Surface V2",
  tags: ["deprecated"],
  component: AgentsListSurfaceV2,
  decorators: [onAgentsRoute],
  parameters: { layout: "fullscreen" },
  args: {
    getComponentHref: (item: AgentComponent) => `/agents/${item.slug}`,
    persistKey: "agents:storybook",
  },
} satisfies Meta<typeof AgentsListSurfaceV2>;

export default meta;

type Story = StoryObj<typeof meta>;

function SurfaceFrame({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <div className="flex h-screen flex-col overflow-hidden">{children}</div>
  );
}

function sourceDecorator(dataSource: AgentComponentsDataSource): Decorator {
  return (Story) => (
    <AgentComponentsDataSourceProvider dataSource={dataSource}>
      <SurfaceFrame>
        <Story />
      </SurfaceFrame>
    </AgentComponentsDataSourceProvider>
  );
}

const PLUGIN_ROWS: AgentComponent[] = [
  makeComponent({
    id: "uuid-story-plugin",
    kind: AgentComponentKind.Plugin,
    name: "acme/release-notes",
    slug: "plugin::acme-release-notes",
  }),
];

const PENDING_SOURCE: AgentComponentsDataSource = {
  detail: () => new Promise(() => undefined),
  honorsDateWindow: true,
  list: () => new Promise(() => undefined),
  scope: "storybook-pending",
};

const REJECTING_SOURCE: AgentComponentsDataSource = {
  detail: () => Promise.reject(new Error("detail unused")),
  honorsDateWindow: true,
  list: () => Promise.reject(new Error("inventory read rejected")),
  scope: "storybook-error",
};

const PLUGINS_TAB_LABEL = "Plugins";
const NO_MATCH_TERM = "zzz-nothing-matches";

export const Default: Story = {
  decorators: [
    sourceDecorator(
      periodOverPeriodDataSource(FIXTURE_COMPONENTS, FIXTURE_COMPONENTS)
    ),
  ],
};

export const Loading: Story = {
  decorators: [sourceDecorator(PENDING_SOURCE)],
};

export const FailedRead: Story = {
  decorators: [sourceDecorator(REJECTING_SOURCE)],
};

export const GenuineEmpty: Story = {
  decorators: [sourceDecorator(periodOverPeriodDataSource([], []))],
};

export const FilteredEmpty: Story = {
  decorators: [
    sourceDecorator(
      periodOverPeriodDataSource(FIXTURE_COMPONENTS, FIXTURE_COMPONENTS)
    ),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const rowName = FIXTURE_COMPONENTS[0]?.name ?? "";
    await expect(await canvas.findAllByText(rowName)).not.toHaveLength(0);
    const search = canvas.getByLabelText(LIST_TOOLBAR_SEARCH_LABEL);
    await userEvent.type(search, NO_MATCH_TERM);
    await expect(search).toHaveValue(NO_MATCH_TERM);
    await waitFor(() => expect(canvas.queryAllByText(rowName)).toHaveLength(0));
  },
};

export const PluginsInventoryEmpty: Story = {
  decorators: [
    sourceDecorator(
      periodOverPeriodDataSource(FIXTURE_COMPONENTS, FIXTURE_COMPONENTS)
    ),
  ],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByLabelText(PLUGINS_TAB_LABEL));
  },
};

export const MetricsPinned: Story = {
  decorators: [
    sourceDecorator(
      periodOverPeriodDataSource(FIXTURE_COMPONENTS, FIXTURE_COMPONENTS)
    ),
  ],
  parameters: {
    appCore: { enabledFlags: [AGENTS_SURFACE_HONESTY_FEATURE_FLAG_KEY] },
  },
};

function onAgentsRoute(Story: Parameters<Decorator>[0]) {
  return (
    <NavigationProvider
      adapter={
        createMemoryNavigation({ initialPath: AGENTS_REMEMBERED_VIEW.route })
          .adapter
      }
    >
      <Story />
    </NavigationProvider>
  );
}
