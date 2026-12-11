import type {
  AgentComponent,
  AgentComponentDetail,
} from "@repo/api/src/types/agent-component";
import { AGENT_COMPONENT_DETAIL_SESSIONS_TAB_MAX_ROWS } from "@repo/api/src/types/agent-component";
import type { AgentSessionListItem } from "@repo/api/src/types/agent-session";
import { formatNumber } from "@repo/app/shared/lib/format-utils";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AGENTS_PAGE_SIZE } from "../../../lib/agents-timeframe";
import { createAgentSessionListItemFixture } from "../../sessions/session-list-fixtures";
import { DetailSessionsTab } from "../detail-sessions-tab";

const TRUE_SESSION_COUNT = 1218;

const ANY_OF_N_SESSIONS = /of \d+ sessions/;
const ANY_NOTICE = /Showing/;
const OF_ZERO_SESSIONS = /of 0 sessions/;
const BOUND_AS_TOTAL = new RegExp(
  `of ${AGENT_COMPONENT_DETAIL_SESSIONS_TAB_MAX_ROWS} sessions`
);

function sessionsTab(count: number): AgentSessionListItem[] {
  return Array.from({ length: count }, (_, i) =>
    createAgentSessionListItemFixture({
      branch: null,
      id: `session-${i + 1}`,
      model: null,
      name: `Session ${i + 1}`,
      prs: [],
      prsMerged: 0,
      repositoryFullName: null,
      sourceArtifactId: null,
      user: null,
    })
  );
}

function renderTab(
  trueCount: number | null,
  delivered: number,
  sessionsTabTruncated = false
): ReturnType<typeof render> {
  const component = {
    id: "component-1",
    name: "Bash",
    sessions: trueCount,
  } as AgentComponent;
  return render(
    <DetailSessionsTab
      component={component}
      sessions={sessionsTab(delivered) as AgentComponentDetail["sessionsTab"]}
      sessionsTabTruncated={sessionsTabTruncated}
    />,
    {
      wrapper: ({ children }) => (
        <AppCoreStoryProviders enabledFlags={[]}>
          {children}
        </AppCoreStoryProviders>
      ),
    }
  );
}

describe("DetailSessionsTab — truncation states the true total (ISS-5464)", () => {
  it("counts the sessions that exist, not the ones in the payload", () => {
    renderTab(TRUE_SESSION_COUNT, AGENT_COMPONENT_DETAIL_SESSIONS_TAB_MAX_ROWS);

    expect(
      screen.getByText(
        `Showing ${AGENTS_PAGE_SIZE} of ${formatNumber(TRUE_SESSION_COUNT)} sessions`
      )
    ).toBeInTheDocument();
    expect(screen.queryByText(BOUND_AS_TOTAL)).toBeNull();
  });

  it("reads unknown rather than inventing a total the producer never computed", () => {
    renderTab(null, AGENT_COMPONENT_DETAIL_SESSIONS_TAB_MAX_ROWS + 5);

    expect(
      screen.getByText(
        `Showing ${AGENTS_PAGE_SIZE} of ${AGENT_COMPONENT_DETAIL_SESSIONS_TAB_MAX_ROWS + 5}+ sessions`
      )
    ).toBeInTheDocument();
    expect(screen.queryByText(ANY_OF_N_SESSIONS)).toBeNull();
  });

  it("says nothing at all for a light component that fits", () => {
    renderTab(12, 12);

    expect(screen.queryByText(ANY_NOTICE)).toBeNull();
  });

  it("still declares truncation when an unknown total arrives exactly at the bound", () => {
    renderTab(null, AGENT_COMPONENT_DETAIL_SESSIONS_TAB_MAX_ROWS, true);

    expect(
      screen.getByText(
        `Showing ${AGENTS_PAGE_SIZE} of ${AGENT_COMPONENT_DETAIL_SESSIONS_TAB_MAX_ROWS}+ sessions`
      )
    ).toBeInTheDocument();
  });

  it("treats a total below the delivered row count as unknown, not as the total", () => {
    renderTab(0, AGENT_COMPONENT_DETAIL_SESSIONS_TAB_MAX_ROWS, true);

    expect(
      screen.getByText(
        `Showing ${AGENTS_PAGE_SIZE} of ${AGENT_COMPONENT_DETAIL_SESSIONS_TAB_MAX_ROWS}+ sessions`
      )
    ).toBeInTheDocument();
    expect(screen.queryByText(OF_ZERO_SESSIONS)).toBeNull();
  });

  it("does not announce a truncation the producer never made (desktop)", () => {
    renderTab(null, AGENT_COMPONENT_DETAIL_SESSIONS_TAB_MAX_ROWS, false);

    expect(screen.queryByText(ANY_NOTICE)).toBeNull();
  });

  it("stays silent on an incredible total when nothing suggests more exist", () => {
    renderTab(0, 3);

    expect(screen.queryByText(ANY_NOTICE)).toBeNull();
  });

  it("keeps the payload bound and the rendered page size in lockstep", () => {
    expect(AGENT_COMPONENT_DETAIL_SESSIONS_TAB_MAX_ROWS).toBe(AGENTS_PAGE_SIZE);
  });
});
