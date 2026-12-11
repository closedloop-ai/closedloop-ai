import type { AgentComponentInvocationSessionTreePage } from "@repo/api/src/types/agent-component-invocation-session-tree";
import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import type { AgentSessionsDataSource } from "@repo/app/agents/data-source/agent-sessions-data-source";
import { AgentSessionsDataSourceProvider } from "@repo/app/agents/data-source/provider";
import { SESSION_TRACE_TAB_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import { createAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
import { AgentSessionShellView } from "../agent-session-shell-view";

const SESSION_ID = "session-1";
const TRACE_TAB_NAME = /^Trace$/;
const OVERVIEW_TAB_NAME = /^Overview$/;
const SESSION_TRACE_HEADING_NAME = /^Session Trace$/;

function overviewDocumentHeading() {
  return screen.getByRole("heading", {
    level: 2,
    name: SESSION_TRACE_HEADING_NAME,
  });
}

function treePage(): AgentComponentInvocationSessionTreePage {
  return { items: [], total: 0 };
}

function makeTreeRead() {
  return vi.fn(async () => treePage());
}
type TreeRead = ReturnType<typeof makeTreeRead>;

function fakeSource(sessionInvocationTree: TreeRead): AgentSessionsDataSource {
  return {
    scope: "test",
    listPage: () => Promise.reject(new Error("listPage unused")),
    listGroups: () => Promise.reject(new Error("listGroups unused")),
    list: vi.fn(),
    detail: vi.fn(),
    usage: vi.fn(),
    analytics: vi.fn(),
    pageData: vi.fn(),
    sessionInvocationTree,
  };
}

function renderWorkspace({
  flagOn,
  href,
  sessionInvocationTree,
}: {
  flagOn: boolean;
  href: string;
  sessionInvocationTree?: TreeRead;
}) {
  const read = sessionInvocationTree ?? makeTreeRead();
  const navigation = createMemoryNavigation({ initialPath: href });
  const session: AgentSessionDetail = {
    ...createAgentSessionDetailFixture(),
    id: SESSION_ID,
  };
  render(
    <AppCoreStoryProviders
      enabledFlags={flagOn ? [SESSION_TRACE_TAB_FEATURE_FLAG_KEY] : []}
      navigationAdapter={navigation.adapter}
    >
      <AgentSessionsDataSourceProvider dataSource={fakeSource(read)}>
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={session}
        />
      </AgentSessionsDataSourceProvider>
    </AppCoreStoryProviders>
  );
  return { read };
}

describe("ISS-10737 the Trace tab is gated by one closed-by-default key", () => {
  it("renders no tab bar at all when the flag is off", () => {
    renderWorkspace({ flagOn: false, href: "/sessions/session-1" });

    expect(screen.queryByRole("tab", { name: TRACE_TAB_NAME })).toBeNull();
    expect(screen.queryByRole("tab", { name: OVERVIEW_TAB_NAME })).toBeNull();
    expect(overviewDocumentHeading()).toBeVisible();
  });

  it("renders both tabs when the flag is on", () => {
    renderWorkspace({ flagOn: true, href: "/sessions/session-1" });

    expect(screen.getByRole("tab", { name: TRACE_TAB_NAME })).toBeVisible();
    expect(screen.getByRole("tab", { name: OVERVIEW_TAB_NAME })).toBeVisible();
  });

  it("defaults to the overview tab, so an existing deep link lands where it did", () => {
    renderWorkspace({ flagOn: true, href: "/sessions/session-1" });

    expect(
      screen.getByRole("tab", { name: OVERVIEW_TAB_NAME })
    ).toHaveAttribute("aria-selected", "true");
    expect(overviewDocumentHeading()).toBeVisible();
  });

  it("issues no invocation-tree read at all while the flag is off", async () => {
    const read = makeTreeRead();
    renderWorkspace({
      flagOn: false,
      href: "/sessions/session-1?tab=trace",
      sessionInvocationTree: read,
    });

    await waitFor(() => {
      expect(overviewDocumentHeading()).toBeVisible();
    });
    expect(read).not.toHaveBeenCalled();
  });

  it("degrades a pasted ?tab=trace to the overview document when the flag is off", () => {
    renderWorkspace({ flagOn: false, href: "/sessions/session-1?tab=trace" });

    expect(overviewDocumentHeading()).toBeVisible();
    expect(screen.queryByRole("tab", { name: TRACE_TAB_NAME })).toBeNull();
  });

  it("opens a pasted ?tab=trace on the Trace tab in a cold render when the flag is on", async () => {
    const read = makeTreeRead();
    renderWorkspace({
      flagOn: true,
      href: "/sessions/session-1?tab=trace",
      sessionInvocationTree: read,
    });

    expect(screen.getByRole("tab", { name: TRACE_TAB_NAME })).toHaveAttribute(
      "aria-selected",
      "true"
    );
    await waitFor(() => {
      expect(read).toHaveBeenCalledWith({ sessionId: SESSION_ID });
    });
  });
});
