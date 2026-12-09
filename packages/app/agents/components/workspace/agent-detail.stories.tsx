import {
  type AgentComponentDetail,
  AgentComponentKind,
  ComponentResolvedState,
  type ComponentVersion,
} from "@repo/api/src/types/agent-component";
import type { Decorator, Meta, StoryObj } from "@storybook/react";
import type { ReactNode } from "react";
import { AGENTS_DEFINITION_EMPTY_STATE_FEATURE_FLAG_KEY } from "../../../shared/lib/feature-flags";
import type { AgentComponentsDataSource } from "../../data-source/agent-components-data-source";
import { AgentComponentsDataSourceProvider } from "../../data-source/provider";
import { makeDetail } from "./agent-component-fixtures";
import { AgentDetail } from "./agent-detail";

function DetailFrame({ children }: Readonly<{ children: ReactNode }>) {
  return <main className="h-screen overflow-auto p-6">{children}</main>;
}

function storyDecorator(detail: AgentComponentDetail): Decorator {
  return (Story) => (
    <AgentComponentsDataSourceProvider dataSource={detailSource(detail)}>
      <DetailFrame>
        <Story />
      </DetailFrame>
    </AgentComponentsDataSourceProvider>
  );
}

const TRUNCATED_DETAIL = makeDetail({
  prompt: "Revision 0 body.",
  versions: [revision(0, true), revision(1, false)],
  versionsTruncated: true,
});

const SINGLE_REVISION_DETAIL = makeDetail({
  id: "uuid-detail-single-revision",
  prompt: "Revision 0 body.",
  versions: [revision(0, true)],
  versionsTruncated: true,
});

const COMPLETE_HISTORY_DETAIL = makeDetail({
  id: "uuid-detail-complete-history",
  prompt: "Revision 0 body.",
  versions: [revision(0, true), revision(1, false)],
});

const meta: Meta<typeof AgentDetail> = {
  title: "Surfaces v1.0/Agents/Agent Detail",
  tags: ["deprecated"],
  component: AgentDetail,
  // No controls: these stories exercise canonical data-source payloads and route tabs.
  parameters: { layout: "fullscreen", controls: { disable: true } },
};

export default meta;

type Story = StoryObj<typeof AgentDetail>;

export const TruncatedWithSelector: Story = {
  args: { backHref: "/acme/agents", slug: TRUNCATED_DETAIL.id },
  decorators: [storyDecorator(TRUNCATED_DETAIL)],
};

export const TruncatedSingleRevision: Story = {
  args: { backHref: "/acme/agents", slug: SINGLE_REVISION_DETAIL.id },
  decorators: [storyDecorator(SINGLE_REVISION_DETAIL)],
};

export const CompleteHistory: Story = {
  args: { backHref: "/acme/agents", slug: COMPLETE_HISTORY_DETAIL.id },
  decorators: [storyDecorator(COMPLETE_HISTORY_DETAIL)],
};

const NEVER_RECORDED_DETAIL = makeDetail({
  id: "uuid-detail-never-recorded",
  kind: AgentComponentKind.Skill,
  name: "Orphan Skill",
  prompt: null,
  resolvedState: ComponentResolvedState.Unresolved,
  slug: "skill::c22ccd46",
  versions: [],
});

const UNAVAILABLE_DETAIL = makeDetail({
  id: "uuid-detail-unavailable",
  kind: AgentComponentKind.Skill,
  name: "Unreadable Skill",
  prompt: null,
  resolvedState: ComponentResolvedState.Inaccessible,
  slug: "skill::inaccessible",
  versions: [],
});

const CAPTURED_EMPTY_DETAIL = makeDetail({
  id: "uuid-detail-captured-empty",
  kind: AgentComponentKind.Skill,
  name: "Empty Skill",
  prompt: null,
  resolvedState: ComponentResolvedState.Resolved,
  slug: "skill::captured-empty",
  versions: [{ ...revision(0, true), content: "" }],
});

export const DefinitionNeverRecorded: Story = {
  args: { backHref: "/acme/agents", slug: NEVER_RECORDED_DETAIL.id },
  decorators: [storyDecorator(NEVER_RECORDED_DETAIL)],
  parameters: {
    appCore: { enabledFlags: [AGENTS_DEFINITION_EMPTY_STATE_FEATURE_FLAG_KEY] },
  },
};

export const DefinitionUnavailable: Story = {
  args: { backHref: "/acme/agents", slug: UNAVAILABLE_DETAIL.id },
  decorators: [storyDecorator(UNAVAILABLE_DETAIL)],
  parameters: {
    appCore: { enabledFlags: [AGENTS_DEFINITION_EMPTY_STATE_FEATURE_FLAG_KEY] },
  },
};

export const DefinitionCapturedEmpty: Story = {
  args: { backHref: "/acme/agents", slug: CAPTURED_EMPTY_DETAIL.id },
  decorators: [storyDecorator(CAPTURED_EMPTY_DETAIL)],
  parameters: {
    appCore: { enabledFlags: [AGENTS_DEFINITION_EMPTY_STATE_FEATURE_FLAG_KEY] },
  },
};

export const DefinitionAbsenceFlagOff: Story = {
  args: { backHref: "/acme/agents", slug: NEVER_RECORDED_DETAIL.id },
  decorators: [storyDecorator(NEVER_RECORDED_DETAIL)],
};

function revision(index: number, isCurrent: boolean): ComponentVersion {
  return {
    hash: `hash000${index}`,
    source: "",
    format: "md",
    createdAt: "2026-06-01T00:00:00.000Z",
    isCurrent,
    content: `Revision ${index} body.`,
  };
}

function detailSource(detail: AgentComponentDetail): AgentComponentsDataSource {
  return {
    scope: "story-agent-detail",
    honorsDateWindow: false,
    list: () => Promise.reject(new Error("list unused in these stories")),
    detail: () => Promise.resolve(detail),
  };
}
