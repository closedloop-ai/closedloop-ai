import {
  SESSION_STATUS,
  STALE_SESSION_DISPLAY_THRESHOLD_HOURS,
} from "@repo/api/src/types/session-status";
import { TRACE_ROW_SELECTOR } from "@repo/app/agents/lib/trace-scroll-target";
import {
  artifactStatusFullLabel,
  artifactStatusLabel,
} from "@repo/app/shared/components/artifact-status/artifact-status-presentation";
import { sessionStatusView } from "@repo/app/shared/lib/artifact-status-adapter";
import { SESSION_DURATION_TICK_MS } from "@repo/app/shared/lib/session-trace/timeline-duration";
import { act, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
import { AgentSessionShellView } from "../agent-session-shell-view";
import { SESSION_TIMELINE_HEADING_ID } from "../session-timeline-header";
import {
  resetTraceComments,
  seedSessionTraceComment,
  withProviders,
} from "./agent-session-detail-view.test-helpers";

const ACTIVE_SESSION_NAME_RE = /Prototype parity session/;
const COMMENTS_HEADING_RE = /Comments/;

const FIXED_NOW = new Date("2026-06-10T12:00:00.000Z");

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.setSystemTime(FIXED_NOW);
});

afterEach(() => {
  vi.useRealTimers();
  resetTraceComments();
});

describe("ISS-5818 D1: the session status chip renders inside the title", () => {
  it("renders the status chip inline with the h1, on the same row", () => {
    render(
      withProviders(
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={activeSessionFixture()}
        />
      )
    );

    const heading = screen.getByRole("heading", {
      level: 1,
      name: ACTIVE_SESSION_NAME_RE,
    });
    const titleRow = heading.parentElement;
    expect(titleRow).not.toBeNull();
    expect(
      within(titleRow as HTMLElement).getByLabelText(SESSION_ACTIVE_STATUS_NAME)
    ).toBeInTheDocument();
  });

  it("keeps badging a silent active run Active in the title, exactly as the list row does", () => {
    render(
      withProviders(
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={staleSessionFixture()}
        />
      )
    );

    const heading = screen.getByRole("heading", { level: 1 });
    const titleRow = heading.parentElement as HTMLElement;
    expect(
      within(titleRow).getByLabelText(SESSION_ACTIVE_STATUS_NAME)
    ).toBeInTheDocument();
    expect(within(titleRow).queryByText("Stale")).toBeNull();
  });

  it("states status ONCE — the collapsed Properties strip stops repeating it", () => {
    const { container } = render(
      withProviders(
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={activeSessionFixture()}
        />
      )
    );

    const preview = container.querySelector(".sd3-props-preview");
    expect(preview).toBeNull();
    expect(readTitleStatusText(container)).toContain(SESSION_ACTIVE_LABEL);
  });
});

describe("ISS-10799: the canonical workspace retires Properties", () => {
  it("orders the canvas Title -> Timeline -> Trace, with attributes on Details", () => {
    const { container } = render(
      withProviders(
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={activeSessionFixture()}
        />
      )
    );

    expect(readRegionOrder(container)).toEqual(["title", "timeline", "trace"]);
  });

  it("pins the Timeline chart rows alone, with the title and Properties outside the sticky box", () => {
    const { container } = render(
      withProviders(
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={activeSessionFixture()}
        />
      )
    );

    const sticky = container.querySelector(".sd3-stickyhead.is-sticky");
    expect(sticky).not.toBeNull();
    const stickyBox = sticky as HTMLElement;
    expect(stickyBox.querySelector("h1")).toBeNull();
    expect(stickyBox.querySelector(".sd3-props")).toBeNull();
    expect(
      stickyBox.querySelector(`#${SESSION_TIMELINE_HEADING_ID}`)
    ).toBeNull();
    expect(stickyBox.querySelector(".sd3-bars2-wrap")).not.toBeNull();
  });
});

describe("ISS-5818 D5: section headings are real headings inside landmarks", () => {
  it("exposes Timeline and Trace as h2s named by their own landmarks", () => {
    const { container } = render(
      withProviders(
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={activeSessionFixture()}
        />
      )
    );

    for (const name of ["Session Timeline", "Session Trace"]) {
      const heading = screen.getByRole("heading", { level: 2, name });
      const section = heading.closest("section[aria-labelledby]");
      expect(
        section,
        `${name} must sit inside a labelled section`
      ).not.toBeNull();
      expect((section as HTMLElement).getAttribute("aria-labelledby")).toBe(
        heading.id
      );
      expect(heading.id).not.toBe("");
    }

    expect(container.querySelectorAll("section[aria-labelledby]")).toHaveLength(
      3
    );
  });

  it("labels the EMPTY timeline the same way, with no activity to plot", () => {
    render(
      withProviders(
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={emptyTimelineSessionFixture()}
        />
      )
    );

    const heading = screen.getByRole("heading", {
      level: 2,
      name: "Session Timeline",
    });
    expect(heading.closest("section[aria-labelledby]")).not.toBeNull();
    expect(
      screen.getByText("No activity recorded for this session.")
    ).toBeInTheDocument();
  });

  it("keeps the timeline heading text untouched — the string is ISS-5129, not this ticket", () => {
    render(
      withProviders(
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={activeSessionFixture()}
        />
      )
    );

    expect(
      screen.getByRole("heading", { level: 2, name: "Session Timeline" })
    ).toBeInTheDocument();
    expect(screen.queryByText("Session Costs Over Time")).toBeNull();
  });
});

describe("ISS-5818 D5: the Comments rail heading", () => {
  it("exposes Comments as an h2 inside the rail's own aside landmark", async () => {
    const session = activeSessionFixture();
    seedSessionTraceComment(session.id);

    render(
      withProviders(
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={session}
        />
      )
    );

    const heading = await screen.findByRole("heading", {
      level: 2,
      name: COMMENTS_HEADING_RE,
    });
    expect(heading.closest("aside")).not.toBeNull();
  });
});

describe("ISS-5818 (#4739 review): the title chip's display derivation", () => {
  it("ISS-10364: badges an awaiting-input run plain Active, since the Waiting word is retired", () => {
    render(
      withProviders(
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={awaitingInputSessionFixture()}
        />
      )
    );

    const titleRow = screen.getByRole("heading", { level: 1 })
      .parentElement as HTMLElement;
    expect(
      within(titleRow).getByLabelText(SESSION_ACTIVE_STATUS_NAME)
    ).toBeInTheDocument();
  });

  it("keeps claiming Active once an open page crosses the old staleness cutoff (ISS-10364)", () => {
    render(
      withProviders(
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={nearlyStaleSessionFixture()}
        />
      )
    );

    const titleRow = screen.getByRole("heading", { level: 1 })
      .parentElement as HTMLElement;
    expect(
      within(titleRow).getByLabelText(SESSION_ACTIVE_STATUS_NAME)
    ).toBeInTheDocument();

    act(() => {
      vi.setSystemTime(
        new Date(FIXED_NOW.getTime() + STALE_CROSSING_ADVANCE_MS)
      );
      vi.advanceTimersByTime(SESSION_DURATION_TICK_MS);
    });

    expect(
      within(titleRow).getByLabelText(SESSION_ACTIVE_STATUS_NAME)
    ).toBeInTheDocument();
    expect(within(titleRow).queryByText("Stale")).toBeNull();
  });
});

describe("ISS-5818 (#4739 review): the Trace landmark's contents", () => {
  it("keeps the transcript inside the labelled Session Trace region", () => {
    const { container } = render(
      withProviders(
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={activeSessionFixture()}
        />
      )
    );

    const heading = screen.getByRole("heading", {
      level: 2,
      name: "Session Trace",
    });
    const region = heading.closest("section");
    expect(region).not.toBeNull();
    expect(
      container.querySelectorAll(TRACE_ROW_SELECTOR).length
    ).toBeGreaterThan(0);
    expect(
      (region as HTMLElement).querySelectorAll(TRACE_ROW_SELECTOR)
    ).toHaveLength(container.querySelectorAll(TRACE_ROW_SELECTOR).length);
  });
});

describe("ISS-5818: web and desktop render the same screen", () => {
  it("produces an identical document outline and region order on both adapters", () => {
    const session = activeSessionFixture();

    const web = render(
      withProviders(
        <AgentSessionShellView
          backHref="/sessions"
          getBranchHref={(id) => `/branches/${id}`}
          isLoading={false}
          session={session}
        />
      )
    );
    const webOutline = readDocumentOutline(web.container);
    const webRegions = readRegionOrder(web.container);
    const webTitleStatus = readTitleStatusText(web.container);
    web.unmount();

    const desktop = render(
      withProviders(
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={session}
        />
      )
    );
    const desktopOutline = readDocumentOutline(desktop.container);
    const desktopRegions = readRegionOrder(desktop.container);
    const desktopTitleStatus = readTitleStatusText(desktop.container);

    expect(desktopOutline).toEqual(webOutline);
    expect(desktopRegions).toEqual(webRegions);
    expect(webTitleStatus).toContain(SESSION_ACTIVE_LABEL);
    expect(desktopTitleStatus).toBe(webTitleStatus);
    expect(webOutline).toContainEqual({
      level: 2,
      text: "Session Timeline",
    });
    expect(webOutline).toContainEqual({ level: 2, text: "Session Trace" });
    expect(webRegions).toEqual(["title", "timeline", "trace"]);
  });
});

function readDocumentOutline(
  container: HTMLElement
): { level: number; text: string }[] {
  return Array.from(container.querySelectorAll("h1, h2, h3")).map((node) => ({
    level: Number(node.tagName.slice(1)),
    text: (node.textContent ?? "").trim(),
  }));
}

function readRegionOrder(container: HTMLElement): string[] {
  const regionBySelector = [
    ["h1", "title"],
    [".sd3-props", "properties"],
    [".sd3-actbar", "timeline"],
    [".sd3-tracehead", "trace"],
  ] as const;
  const nodes = container.querySelectorAll(
    regionBySelector.map(([selector]) => selector).join(", ")
  );
  const order: string[] = [];
  for (const node of Array.from(nodes)) {
    const match = regionBySelector.find(([selector]) => node.matches(selector));
    if (match && !order.includes(match[1])) {
      order.push(match[1]);
    }
  }
  return order;
}

function readTitleStatusText(container: HTMLElement): string | null {
  const heading = container.querySelector("h1");
  const chip = heading?.parentElement?.querySelector('[data-slot="badge"]');
  return chip?.textContent?.trim() ?? null;
}

function activeSessionFixture() {
  return createAgentSessionDetailFixture({
    name: "Prototype parity session",
    status: SESSION_STATUS.ACTIVE,
    lastActivityAt: FIXED_NOW,
  });
}

function emptyTimelineSessionFixture() {
  return createAgentSessionDetailFixture({
    name: "Empty timeline session",
    status: SESSION_STATUS.ACTIVE,
    lastActivityAt: FIXED_NOW,
    activityBuckets: [],
    markers: [],
    turnItems: [],
    events: [],
  });
}

function staleSessionFixture() {
  return createAgentSessionDetailFixture({
    name: "Silent parity session",
    status: SESSION_STATUS.ACTIVE,
    startedAt: new Date("2020-01-01T00:00:00.000Z"),
    lastActivityAt: new Date("2020-01-01T00:00:00.000Z"),
  });
}

const HOUR_MS = 3_600_000;
const STALE_CROSSING_ADVANCE_MS = 2 * HOUR_MS;

function awaitingInputSessionFixture() {
  return createAgentSessionDetailFixture({
    awaitingInputSince: new Date(FIXED_NOW.getTime() - HOUR_MS),
    endedAt: null,
    lastActivityAt: new Date(FIXED_NOW.getTime() - HOUR_MS),
    name: "Awaiting input parity session",
    status: SESSION_STATUS.ACTIVE,
  });
}

function nearlyStaleSessionFixture() {
  const lastActivityAt = new Date(
    FIXED_NOW.getTime() - (STALE_SESSION_DISPLAY_THRESHOLD_HOURS - 1) * HOUR_MS
  );
  return createAgentSessionDetailFixture({
    endedAt: null,
    lastActivityAt,
    name: "Going quiet parity session",
    startedAt: lastActivityAt,
    status: SESSION_STATUS.ACTIVE,
  });
}

const SESSION_ACTIVE_LABEL = artifactStatusLabel(
  sessionStatusView("status-label", SESSION_STATUS.ACTIVE)
);
const SESSION_ACTIVE_STATUS_NAME = artifactStatusFullLabel(
  sessionStatusView("status-label", SESSION_STATUS.ACTIVE)
);
