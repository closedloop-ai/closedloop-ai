import {
  type AgentComponent,
  AgentComponentKind,
  AgentComponentSortDir,
  AgentMetricMode,
  Harness,
  SourceType,
} from "@repo/api/src/types/agent-component";
import { ComponentScope } from "@repo/api/src/types/component-scope";
import type { Decorator, Meta, StoryObj } from "@storybook/react";
import type { ReactNode } from "react";
import { expect, fn, within } from "storybook/test";
import { AGENTS_SOURCE_PROVENANCE_FEATURE_FLAG_KEY } from "../../../shared/lib/feature-flags";
import { makeComponent } from "./agent-component-fixtures";
import { AgentsTable } from "./agents-table";

function TableFrame({ children }: Readonly<{ children: ReactNode }>) {
  return <main className="h-96 overflow-auto">{children}</main>;
}

const storyDecorator: Decorator = (Story) => (
  <TableFrame>
    <Story />
  </TableFrame>
);

const MIXED_MAGNITUDE_COMPONENTS: AgentComponent[] = [
  makeComponent({
    id: "uuid-sub-1",
    slug: "subagent::orchestrator",
    name: "My Orchestrator Agent",
    kind: AgentComponentKind.Subagent,
    invocations: 1234,
    sessions: 8,
    versionCount: 12,
    locPerDollar: 12.4,
  }),
  makeComponent({
    id: "uuid-sub-2",
    slug: "subagent::reviewer",
    name: "Code Review Agent",
    kind: AgentComponentKind.Subagent,
    invocations: 87,
    sessions: 41,
    versionCount: 3,
    locPerDollar: 0.88,
  }),
  makeComponent({
    id: "uuid-sub-3",
    slug: "subagent::migrator",
    name: "Schema Migration Agent",
    kind: AgentComponentKind.Subagent,
    invocations: 5,
    sessions: 2,
    versionCount: 2,
    locPerDollar: 1234.5,
  }),
];

const MIXED_WITH_UNAVAILABLE_COMPONENTS: AgentComponent[] = [
  ...MIXED_MAGNITUDE_COMPONENTS.slice(0, 2),
  makeComponent({
    id: "uuid-sub-never-run",
    slug: "subagent::never-invoked",
    name: "Discovered, Never Invoked",
    kind: AgentComponentKind.Subagent,
    invocations: null,
    sessions: null,
    locPerDollar: null,
  }),
];

const METRIC_PRECISION_COMPONENTS: AgentComponent[] = [
  makeComponent({
    id: "uuid-metric-large",
    slug: "subagent::high-yield",
    name: "High Yield Agent",
    kind: AgentComponentKind.Subagent,
    invocations: 1204,
    sessions: 96,
    versionCount: 4,
    locPerDollar: 1234.5,
  }),
  makeComponent({
    id: "uuid-metric-small",
    slug: "subagent::low-yield",
    name: "Low Yield Agent",
    kind: AgentComponentKind.Subagent,
    invocations: 61,
    sessions: 12,
    versionCount: 2,
    locPerDollar: 0.88,
  }),
  makeComponent({
    id: "uuid-metric-below-floor",
    slug: "subagent::sub-threshold",
    name: "Sub Threshold Agent",
    kind: AgentComponentKind.Subagent,
    invocations: 9,
    sessions: 4,
    versionCount: 1,
    locPerDollar: 0.004,
  }),
  makeComponent({
    id: "uuid-metric-true-zero",
    slug: "subagent::no-merged-lines",
    name: "Nothing Merged Agent",
    kind: AgentComponentKind.Subagent,
    invocations: 33,
    sessions: 7,
    versionCount: 1,
    locPerDollar: 0,
  }),
  makeComponent({
    id: "uuid-metric-unavailable",
    slug: "subagent::uncosted",
    name: "Uncosted Agent",
    kind: AgentComponentKind.Subagent,
    invocations: null,
    sessions: null,
    locPerDollar: null,
  }),
];

const TYPE_PRESENTATION_COMPONENTS: AgentComponent[] = [
  makeComponent({
    harness: Harness.Claude,
    id: "uuid-type-skill",
    kind: AgentComponentKind.Skill,
    name: "Release Notes Skill",
    slug: "skill::release-notes",
  }),
  makeComponent({
    harness: Harness.Codex,
    id: "uuid-type-mcp",
    kind: AgentComponentKind.Mcp,
    name: "Issue Tracker MCP",
    slug: "mcp::issue-tracker",
  }),
  makeComponent({
    harness: Harness.Opencode,
    id: "uuid-type-tool",
    kind: AgentComponentKind.Tool,
    name: "Repository Search Tool",
    slug: "tool::repository-search",
  }),
  makeComponent({
    harness: Harness.Both,
    id: "uuid-type-config",
    kind: AgentComponentKind.Config,
    name: "Team Conventions",
    slug: "config::team-conventions",
  }),
];

const meta = {
  title: "Composites v1.0/Agents/Workspace/Agents Table",
  tags: ["deprecated"],
  component: AgentsTable,
  parameters: { layout: "fullscreen" },
  args: {
    items: MIXED_MAGNITUDE_COMPONENTS,
    metricMode: AgentMetricMode.LocPerDollar,
    mode: "expanded",
    onSort: fn(),
    sortBy: "name",
    sortDir: AgentComponentSortDir.Asc,
  },
  decorators: [storyDecorator],
} satisfies Meta<typeof AgentsTable>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const AlignedWithUnavailableCounts: Story = {
  args: { items: MIXED_WITH_UNAVAILABLE_COMPONENTS },
};

export const NarrowCardFallback: Story = {
  args: { items: MIXED_WITH_UNAVAILABLE_COMPONENTS, mode: "compact" },
};

export const TypePresentationInExpandedGrid: Story = {
  args: { items: TYPE_PRESENTATION_COMPONENTS },
};

export const TypePresentationInCompactCards: Story = {
  args: { items: TYPE_PRESENTATION_COMPONENTS, mode: "compact" },
};

export const MetricPrecisionInGrid: Story = {
  args: {
    items: METRIC_PRECISION_COMPONENTS,
    sortBy: "metric",
    sortDir: AgentComponentSortDir.Desc,
  },
};

const SOURCE_PROVENANCE_FLAGS = [
  AGENTS_SOURCE_PROVENANCE_FEATURE_FLAG_KEY,
] as const;

const SOURCE_PROVENANCE_COMPONENTS: AgentComponent[] = [
  makeComponent({
    id: "uuid-skill-python",
    slug: "skill::python",
    name: "Python Expert Skill",
    kind: AgentComponentKind.Skill,
    sourceType: SourceType.Repo,
    source: "skill::python",
    honestSource: {
      hasProvenance: true,
      source: ComponentScope.User,
      sourceType: SourceType.Local,
    },
  }),
  makeComponent({
    id: "uuid-plugin-code",
    slug: "plugin::code",
    name: "code",
    kind: AgentComponentKind.Plugin,
    sourceType: SourceType.Pack,
    source: "code",
    honestSource: {
      hasProvenance: false,
      source: null,
      sourceType: SourceType.Local,
    },
  }),
  makeComponent({
    id: "uuid-sub-orchestrator",
    slug: "subagent::orchestrator",
    name: "My Orchestrator Agent",
    kind: AgentComponentKind.Subagent,
    sourceType: SourceType.Repo,
    source: "acme/agent-packs",
    honestSource: {
      hasProvenance: true,
      source: "acme/agent-packs",
      sourceType: SourceType.Repo,
    },
  }),
];

export const SourceEchoBaseline: Story = {
  args: { items: SOURCE_PROVENANCE_COMPONENTS },
};

export const SourceProvenanceHonest: Story = {
  args: { items: SOURCE_PROVENANCE_COMPONENTS },
  parameters: { appCore: { enabledFlags: SOURCE_PROVENANCE_FLAGS } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(canvas.getByText(ComponentScope.User)).toBeInTheDocument();
    await expect(canvas.queryByText("skill::python")).not.toBeInTheDocument();
  },
};
