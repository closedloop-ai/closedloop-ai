import {
  AgentComponentInvocationAnchorKind,
  AgentComponentInvocationAttributionStatus,
  AgentComponentInvocationEvidenceClass,
  AgentComponentInvocationKind,
  AgentComponentInvocationRelationship,
} from "@repo/api/src/types/agent-component-invocation";
import type { AgentComponentInvocationSessionTreePage } from "@repo/api/src/types/agent-component-invocation-session-tree";
import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import type { AgentSessionsDataSource } from "@repo/app/agents/data-source/agent-sessions-data-source";
import { AgentSessionsDataSourceProvider } from "@repo/app/agents/data-source/provider";
import {
  AGENTS_NAV_FEATURE_FLAG_KEY,
  SESSION_TRACE_COMPONENT_DRILLDOWN_FEATURE_FLAG_KEY,
  SESSION_TRACE_TAB_FEATURE_FLAG_KEY,
} from "@repo/app/shared/lib/feature-flags";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import { createAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
import { AgentSessionShellView } from "../agent-session-shell-view";

const SESSION_ID = "session-1";
const COMPONENT_KEY = "Code-Review";
const SPAN_REGION = `Span detail: ${COMPONENT_KEY}`;
const TRACE_WITH_SPAN_HREF = `/sessions/${SESSION_ID}?tab=trace&span=inv-0`;

function treePage(): AgentComponentInvocationSessionTreePage {
  return {
    items: [
      {
        id: "row-0",
        externalInvocationId: "inv-0",
        sessionId: SESSION_ID,
        externalSessionId: SESSION_ID,
        sourceSessionId: SESSION_ID,
        kind: AgentComponentInvocationKind.Skill,
        componentKey: COMPONENT_KEY,
        relationship: AgentComponentInvocationRelationship.Direct,
        invokedAt: "2026-09-20T09:00:00.000Z",
        sequence: 0,
        anchor: { kind: AgentComponentInvocationAnchorKind.Session },
        status: AgentComponentInvocationAttributionStatus.Matched,
        evidenceClass: AgentComponentInvocationEvidenceClass.TranscriptSnapshot,
      },
    ],
    total: 1,
  };
}

function fakeSource(): AgentSessionsDataSource {
  return {
    scope: "test",
    listPage: () => Promise.reject(new Error("listPage unused")),
    listGroups: () => Promise.reject(new Error("listGroups unused")),
    list: vi.fn(),
    detail: vi.fn(),
    usage: vi.fn(),
    analytics: vi.fn(),
    pageData: vi.fn(),
    sessionInvocationTree: vi.fn(async () => treePage()),
  };
}

function renderTraceWithSelectedSpan(enabledFlags: readonly string[]) {
  const navigation = createMemoryNavigation({
    initialPath: TRACE_WITH_SPAN_HREF,
  });
  const session: AgentSessionDetail = {
    ...createAgentSessionDetailFixture(),
    id: SESSION_ID,
  };
  render(
    <AppCoreStoryProviders
      enabledFlags={[...enabledFlags]}
      navigationAdapter={navigation.adapter}
    >
      <AgentSessionsDataSourceProvider dataSource={fakeSource()}>
        <AgentSessionShellView
          backHref="/sessions"
          getComponentHref={(componentSlug) =>
            `/acme/agents/${encodeURIComponent(componentSlug)}`
          }
          isLoading={false}
          session={session}
        />
      </AgentSessionsDataSourceProvider>
    </AppCoreStoryProviders>
  );
}

describe("ISS-11102 a selected trace span drills into its component's detail", () => {
  it("links the span's component to the agent detail route the shell builds", async () => {
    renderTraceWithSelectedSpan([
      SESSION_TRACE_TAB_FEATURE_FLAG_KEY,
      SESSION_TRACE_COMPONENT_DRILLDOWN_FEATURE_FLAG_KEY,
      AGENTS_NAV_FEATURE_FLAG_KEY,
    ]);

    const region = await screen.findByRole("region", { name: SPAN_REGION });
    expect(
      within(region).getByRole("link", { name: COMPONENT_KEY })
    ).toHaveAttribute("href", "/acme/agents/skill%3A%3Acode-review");
  });

  it("renders the component as plain text while the drill-down key is off", async () => {
    renderTraceWithSelectedSpan([
      SESSION_TRACE_TAB_FEATURE_FLAG_KEY,
      AGENTS_NAV_FEATURE_FLAG_KEY,
    ]);

    const region = await screen.findByRole("region", { name: SPAN_REGION });
    expect(within(region).getByText(COMPONENT_KEY)).toBeVisible();
    expect(within(region).queryByRole("link")).toBeNull();
  });

  it("renders the component as plain text while the agents surface it targets is off", async () => {
    renderTraceWithSelectedSpan([
      SESSION_TRACE_TAB_FEATURE_FLAG_KEY,
      SESSION_TRACE_COMPONENT_DRILLDOWN_FEATURE_FLAG_KEY,
    ]);

    const region = await screen.findByRole("region", { name: SPAN_REGION });
    expect(within(region).getByText(COMPONENT_KEY)).toBeVisible();
    expect(within(region).queryByRole("link")).toBeNull();
  });
});
