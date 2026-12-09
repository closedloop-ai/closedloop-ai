import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { TranscriptDisposition } from "@repo/api/src/types/transcript-disposition-constants";
import { restoreTimeZone } from "@repo/app/shared/test-fixtures/tz-utils";
import { GRID_EMPTY_VALUE_GLYPH } from "@repo/design-system/components/ui/grid-table-card";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_ANALYTICS_TITLE } from "../agent-session-detail-analytics-tabs";
import {
  createAgentSessionDetailFixture,
  emptyAgentsAgentSessionDetailFixture,
  longContentAgentSessionDetailFixture,
  nullDateAgentSessionDetailFixture,
  populatedAgentSessionDetailFixture,
} from "../agent-session-detail-fixtures";
import { AgentSessionShellView } from "../agent-session-shell-view";
import {
  type AgentSessionDetailContent,
  buildSessionDetailContent,
} from "../detail-content";
import { SESSION_TIMELINE_SECTION_TITLE } from "../session-detail-panels";
import {
  resetTraceComments,
  withProviders,
} from "./agent-session-detail-view.test-helpers";
import { sessionDetailsValue } from "./session-details-test-helpers";

const BACK_TO_SESSIONS_LINK_NAME = /back to sessions/i;
const LONG_SESSION_TITLE = /A very long shared agent session detail title/;
const _PR_1634_OPEN_LINK_NAME = /1634\s*open/i;
const _FEA_3628_LINK_NAME = /FEA-3628/;
const _PRD_538_LINK_NAME = /PRD-538/;
const COPY_SESSION_ID_BUTTON_NAME = /copy session id/i;
const SYNC_STATUS_NOW = new Date("2026-06-10T12:30:00.000Z");
const SYNC_STATUS_VALUE_TEXT = "Synced · Last synced 11 min ago";
const LONG_MODEL_NAME =
  "anthropic/claude-opus-4-1-with-extra-long-provider-and-routing-label";
const LONG_REPOSITORY_NAME =
  "closedloop-ai/repository-with-a-very-long-name-for-responsive-session-panels";
const CACHE_WRITE_LABEL = "Cache Write";
const ORIGINAL_CLIPBOARD_DESCRIPTOR = Object.getOwnPropertyDescriptor(
  globalThis.navigator,
  "clipboard"
);
afterEach(() => {
  resetTraceComments();
  vi.restoreAllMocks();
  if (ORIGINAL_CLIPBOARD_DESCRIPTOR) {
    Object.defineProperty(
      globalThis.navigator,
      "clipboard",
      ORIGINAL_CLIPBOARD_DESCRIPTOR
    );
    return;
  }
  Reflect.deleteProperty(globalThis.navigator, "clipboard");
});

describe("Session shell detail values and safe content", () => {
  it("renders loading and not-found states from the shared body", () => {
    const { rerender } = renderDetail(
      <AgentSessionShellView backHref="/sessions" isLoading />
    );

    expect(document.querySelector(".animate-pulse")).toBeInTheDocument();

    rerender(
      withProviders(
        <AgentSessionShellView backHref="/sessions" isLoading={false} />
      )
    );

    expect(screen.getByText("Session not found")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: BACK_TO_SESSIONS_LINK_NAME })
    ).toHaveAttribute("href", "/sessions");
  });

  it("renders populated detail without invalid placeholder leaks", async () => {
    const user = userEvent.setup();
    renderDetail(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={populatedAgentSessionDetailFixture}
      />
    );
    expect(screen.getByText("Desktop implementation session")).toBeVisible();
    expect(screen.getByText("Session Trace")).toBeVisible();
    expect(
      document.querySelector(".sd3-tracehead .sd3-th-count")
    ).toHaveTextContent(
      `${populatedAgentSessionDetailFixture.turnItems?.length.toLocaleString()} events`
    );
    expect(screen.getByText("Session Timeline")).toBeVisible();
    expect(
      document.querySelectorAll(".sd3-bar2.stacked").length
    ).toBeGreaterThan(0);
    const idleOrGapCount =
      document.querySelectorAll(".sd3-bar2.idle").length +
      document.querySelectorAll(".sd3-bar2.cb-gap").length;
    expect(idleOrGapCount).toBeGreaterThan(0);
    expect(document.querySelector(".sd3-props-preview")).toBeNull();
    expect(document.querySelector(".sd3-statstrip")).toBeNull();
    expect(bodyText()).not.toContain(AGENT_ANALYTICS_TITLE);
    expect(bodyText()).not.toContain(SESSION_TIMELINE_SECTION_TITLE);
    await user.click(screen.getByRole("tab", { name: "Details" }));
    expect(screen.getByText("closedloop-ai/closedloop-ai")).toBeVisible();
    for (const invalid of ["Invalid Date", "undefined", "NaN"]) {
      expect(bodyText()).not.toContain(invalid);
    }
  });

  it("names each session status on the expanded Status row", () => {
    for (const [status, label] of [
      [SESSION_STATUS.INACTIVE, "Completed"],
      [SESSION_STATUS.ERROR, "Failed"],
      ["stale", "Running"],
    ] as const) {
      const { unmount } = renderDetail(
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={createAgentSessionDetailFixture({ status })}
        />
      );

      fireEvent.mouseDown(screen.getByRole("tab", { name: "Details" }), {
        button: 0,
        ctrlKey: false,
      });
      const row = screen
        .getByText("Status")
        .closest("[data-details-field]") as HTMLElement | null;
      expect(row, `${status} must render a Status row`).not.toBeNull();
      expect(row).toHaveTextContent(label);
      unmount();
    }
  });

  it("renders the source-backed values in the canonical Details groups (ISS-10799)", async () => {
    const user = userEvent.setup();
    renderDetail(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={populatedAgentSessionDetailFixture}
      />
    );
    await user.click(screen.getByRole("tab", { name: "Details" }));
    for (const [id, value] of [
      ["session-id", "ext-session-1"],
      ["repository", "closedloop-ai/closedloop-ai"],
      ["cost", "$4.82"],
      ["duration", "20m"],
      ["autonomy", "82"],
      ["input-tokens", "12,000"],
      ["output-tokens", "3,200"],
      ["cache-read-tokens", "900"],
      ["cache-write-tokens", "400"],
      ["turn-count", "8"],
      ["steer-count", "1"],
    ]) {
      expect(
        document.querySelector(`[data-details-field="${id}"]`),
        id
      ).toHaveTextContent(value);
    }
    expect(
      screen.getByRole("heading", { name: "Artifact details" })
    ).toBeVisible();
    expect(
      screen.getByRole("heading", { name: "Session details" })
    ).toBeVisible();
    for (const id of [
      "compute-target",
      "worktree",
      "base-branch",
      "source-artifact",
      "source-loop",
      "files-changed",
      "lines-changed",
    ]) {
      expect(
        document.querySelector(`[data-details-field="${id}"]`),
        id
      ).toBeNull();
    }
    for (const invalid of ["Invalid Date", "undefined", "NaN"]) {
      expect(bodyText()).not.toContain(invalid);
    }
  });

  it("FEA-3529: renders the transcript sync-state row when the flag is enabled", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(SYNC_STATUS_NOW);
    try {
      const user = userEvent.setup();
      render(
        withProviders(
          <AgentSessionShellView
            backHref="/sessions"
            isLoading={false}
            session={createAgentSessionDetailFixture({
              transcriptDisposition: TranscriptDisposition.Synced,
            })}
          />
        )
      );

      await user.click(screen.getByRole("tab", { name: "Details" }));

      expect(
        document.querySelector('[data-details-field="sync"]')
      ).toHaveTextContent("Sync");
      expect(screen.getByText(SYNC_STATUS_VALUE_TEXT)).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("FEA-3725: renders the Owner row with the display name and no flags enabled", async () => {
    const user = userEvent.setup();
    renderDetail(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={createAgentSessionDetailFixture({
          user: {
            id: "user-owner",
            firstName: "Grace",
            lastName: "Hopper",
            email: "grace@example.com",
            avatarUrl: null,
          },
        })}
      />
    );

    await user.click(screen.getByRole("tab", { name: "Details" }));

    const ownerRow = screen.getByText("Owner").closest("[data-details-field]");
    expect(ownerRow).toHaveTextContent("Grace Hopper");
  });

  it("FEA-3725: renders the Owner row with an em-dash when the session has no owner", async () => {
    const user = userEvent.setup();
    renderDetail(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={createAgentSessionDetailFixture({ user: null })}
      />
    );

    await user.click(screen.getByRole("tab", { name: "Details" }));

    const ownerRow = screen.getByText("Owner").closest("[data-details-field]");
    expect(ownerRow).toHaveTextContent("Owner—");
  });

  it("copies the external session id from Details", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(globalThis.navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    renderDetail(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={populatedAgentSessionDetailFixture}
      />
    );

    await user.click(screen.getByRole("tab", { name: "Details" }));
    await user.click(
      screen.getByRole("button", { name: COPY_SESSION_ID_BUTTON_NAME })
    );

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith("ext-session-1");
      expect(
        screen.getByRole("button", { name: "Copied session id" })
      ).toBeVisible();
    });
  });

  it("keeps long model and repository values shrinkable with their full value available", async () => {
    const user = userEvent.setup();
    renderDetail(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={createAgentSessionDetailFixture({
          primaryModel: LONG_MODEL_NAME,
          repo: LONG_REPOSITORY_NAME,
          repositoryFullName: LONG_REPOSITORY_NAME,
        })}
      />
    );
    expect(document.querySelector(".sd3-props-preview")).toBeNull();
    await user.click(screen.getByRole("tab", { name: "Details" }));
    for (const [id, value] of [
      ["model", LONG_MODEL_NAME],
      ["repository", LONG_REPOSITORY_NAME],
    ]) {
      const row = document.querySelector<HTMLElement>(
        `[data-details-field="${id}"]`
      );
      if (!row) {
        throw new Error(`Missing ${id} row`);
      }
      const text = within(row).getByText(value);
      expect(text).toBeVisible();
      expect(text).toHaveClass("truncate");
      expect(text).toHaveAttribute("title", value);
    }
  });

  it("keeps null and invalid dates user-safe in derived content", () => {
    const content = buildSessionDetailContent(
      nullDateAgentSessionDetailFixture
    );

    expect(flattenContentText(content)).not.toContain("Invalid Date");
    expect(flattenContentText(content)).not.toContain("NaN");

    renderDetail(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={nullDateAgentSessionDetailFixture}
      />
    );

    expect(screen.getByText("Null date session")).toBeInTheDocument();
    expect(bodyText()).not.toContain("Invalid Date");
    expect(bodyText()).not.toContain("undefined");
    expect(bodyText()).not.toContain("NaN");
  });

  it("groups near-midnight UTC events by the viewer-local calendar date", () => {
    const originalTz = process.env.TZ;
    process.env.TZ = "America/New_York";
    try {
      const content = buildSessionDetailContent(
        createAgentSessionDetailFixture({
          events: [
            {
              externalEventId: "near-midnight-event",
              agentExternalId: "agent-main",
              eventType: "tool_use",
              toolName: "node",
              summary: "Near-midnight timestamp.",
              createdAt: "2026-01-01T01:30:00.000Z",
            },
          ],
        })
      );

      expect(content.eventData.groups).toHaveLength(1);
      expect(content.eventData.groups[0]).toMatchObject({
        id: "2025-12-31",
        title: "Dec 31, 2025",
      });
      expect(content.eventData.groups[0]?.events[0]?.createdAt).toBe(
        "2026-01-01T01:30:00.000Z"
      );
    } finally {
      restoreTimeZone(originalTz);
    }
  });

  it("renders empty-agent and long-content states without debug copy", () => {
    const { rerender } = renderDetail(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={emptyAgentsAgentSessionDetailFixture}
      />
    );

    expect(screen.getByText("Empty agent session")).toBeInTheDocument();

    rerender(
      withProviders(
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={longContentAgentSessionDetailFixture}
        />
      )
    );

    expect(screen.getByText(LONG_SESSION_TITLE)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("debug");
    expect(document.body.textContent).not.toContain("storybook");
  });
});

describe("FEA-3419 cache-write TTL breakdown row", () => {
  const cacheSplitFixture = createAgentSessionDetailFixture({
    tokenUsageByModel: [
      {
        model: "claude-opus-4-5",
        inputTokens: 100,
        outputTokens: 50,
        cacheReadTokens: 0,
        cacheWriteTokens: 4608,
        cacheWrite5mTokens: 4096,
        cacheWrite1hTokens: 512,
      },
    ],
  });

  async function openProperties() {
    const user = userEvent.setup();
    await user.click(screen.getByRole("tab", { name: "Details" }));
  }

  it("renders the 5m vs 1h split when the typed usage carries it", async () => {
    render(
      withProviders(
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={cacheSplitFixture}
        />
      )
    );

    await openProperties();

    const label = screen.getByText(CACHE_WRITE_LABEL);
    expect(label.closest("[data-details-field]")).toHaveTextContent(
      `${CACHE_WRITE_LABEL}4,096 (5m TTL) | 512 (1h TTL)`
    );
  });

  it("hides the row when the session reports no split", async () => {
    render(
      withProviders(
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={populatedAgentSessionDetailFixture}
        />
      )
    );

    await openProperties();

    expect(screen.queryByText(CACHE_WRITE_LABEL)).not.toBeInTheDocument();
  });
});

describe("ISS-4418 session detail Cost property honesty", () => {
  const staleDisplayCost = "$4.82";
  const zeroUsageSubscriptionFixture = createAgentSessionDetailFixture({
    billingMode: "pro",
    cost: staleDisplayCost,
    estimatedCost: 0,
    turns: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    toolUseCount: 0,
    toolCallsTotal: 0,
    tokensIn: 0,
    tokensOut: 0,
    cache: 0,
    cacheWrite: 0,
    tokenUsageByModel: [],
  });

  it("draws the estimated-cost row as a dash instead of claiming the stale display cost (ISS-12197, ISS-13169)", async () => {
    renderDetail(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading={false}
        session={zeroUsageSubscriptionFixture}
      />
    );
    await userEvent.setup().click(screen.getByRole("tab", { name: "Details" }));
    expect(sessionDetailsValue("Estimated cost").textContent).toBe(
      GRID_EMPTY_VALUE_GLYPH
    );
    const details = screen.getByRole("region", { name: "Session details" });
    expect(details).not.toHaveTextContent(staleDisplayCost);
    expect(details).not.toHaveTextContent("$0.00");
  });
});

function renderDetail(ui: React.ReactElement) {
  return render(withProviders(ui));
}

function bodyText() {
  return document.body.textContent ?? "";
}

function flattenContentText(content: AgentSessionDetailContent): string {
  return JSON.stringify(content);
}
