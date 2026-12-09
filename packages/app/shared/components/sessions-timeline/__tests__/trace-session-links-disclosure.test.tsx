import {
  completeSessionsTrace,
  sessionsPanelDetail,
} from "@repo/app/test/fixtures/sessions-timeline/panel-fixtures";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef } from "react";
import { describe, expect, it } from "vitest";
import {
  SessionsTimelinePanel,
  type SessionsTimelinePanelProps,
} from "../timeline-panel";
import { TRACE_SESSION_LINKS_LABEL } from "../trace-session-links";

const TWO_SESSIONS_RE = /2 sessions/;

function panel(
  detail = sessionsPanelDetail,
  over: Partial<SessionsTimelinePanelProps> = {}
) {
  return (
    <NavigationProvider adapter={createMemoryNavigation().adapter}>
      <SessionsTimelinePanel
        detail={detail}
        getSessionHref={(sessionId) => `/fixture-org/sessions/${sessionId}`}
        scrollElementRef={createRef<HTMLDivElement>()}
        trace={{ data: completeSessionsTrace, isLoading: false }}
        {...over}
      />
    </NavigationProvider>
  );
}

function sessionLinks() {
  return screen.queryByRole("navigation", {
    name: TRACE_SESSION_LINKS_LABEL,
  });
}

function countToggle() {
  return screen.getByRole("button", { name: TWO_SESSIONS_RE });
}

describe("Branch trace session links disclosure (ISS-12448)", () => {
  it("starts collapsed and opens and closes from the session count", async () => {
    render(panel());

    expect(sessionLinks()).toBeNull();
    expect(countToggle()).toHaveAttribute("aria-expanded", "false");
    expect(
      document.getElementById(countToggle().getAttribute("aria-controls") ?? "")
    ).toHaveAttribute("hidden");

    await userEvent.click(countToggle());
    const nav = sessionLinks();
    expect(nav).not.toBeNull();
    expect(countToggle()).toHaveAttribute("aria-expanded", "true");
    expect(countToggle()).toHaveAttribute("aria-controls", nav?.id);

    await userEvent.click(countToggle());
    expect(sessionLinks()).toBeNull();
  });

  it("collapses again when the panel moves to another Branch", async () => {
    const { rerender } = render(panel());
    await userEvent.click(countToggle());
    expect(sessionLinks()).not.toBeNull();

    rerender(panel({ ...sessionsPanelDetail, id: "another-branch" }));

    expect(sessionLinks()).toBeNull();
    expect(countToggle()).toHaveAttribute("aria-expanded", "false");
  });

  it("keeps the links open when the heading shows no count to toggle them", () => {
    render(
      panel(sessionsPanelDetail, {
        showBranchContext: false,
        trace: {
          data: { ...completeSessionsTrace, qualifyingSessionCount: null },
          isLoading: false,
        },
      })
    );

    expect(sessionLinks()).not.toBeNull();
    expect(screen.queryByRole("button", { name: TWO_SESSIONS_RE })).toBeNull();
  });
});
