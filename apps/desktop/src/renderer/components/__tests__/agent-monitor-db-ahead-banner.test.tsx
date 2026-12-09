import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AgentMonitorRuntimeStatusKind } from "../../../shared/agent-monitor-status";
import { parseAgentMonitorStatus } from "../../hooks/use-agent-monitor-status";
import { __resetRuntimeStatusPollForTests } from "../../hooks/use-runtime-status-poll";
import {
  AgentMonitorDbAheadBanner,
  DB_AHEAD_BANNER_MESSAGE,
} from "../agent-monitor-db-ahead-banner";

const DB_AHEAD_COPY = DB_AHEAD_BANNER_MESSAGE;
const CHECK_FOR_UPDATES_LABEL = /check for updates/i;
const RE_BANNED_BANNER_COPY = /[—–]|database|migration|paused/i;
const E2E_PINNED_PHRASE = "saved by a newer version of this app";

const originalDesktopApi = Object.getOwnPropertyDescriptor(
  window,
  "desktopApi"
);

function installRuntimeStatus(
  status: unknown,
  extra: Record<string, unknown> = {}
): ReturnType<typeof vi.fn> {
  const getRuntimeStatus = vi.fn(() => Promise.resolve(status));
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: { getRuntimeStatus, ...extra },
    writable: true,
  });
  return getRuntimeStatus;
}

async function flushPoll(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
}

describe("AgentMonitorDbAheadBanner", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    __resetRuntimeStatusPollForTests();
    vi.useRealTimers();
    vi.restoreAllMocks();
    if (originalDesktopApi) {
      Object.defineProperty(window, "desktopApi", originalDesktopApi);
    } else {
      Reflect.deleteProperty(window, "desktopApi");
    }
  });

  it("keeps the banner copy tight, plain, and in sync with the e2e pin", () => {
    expect(DB_AHEAD_BANNER_MESSAGE).toContain(E2E_PINNED_PHRASE);
    expect(DB_AHEAD_BANNER_MESSAGE.startsWith("Agent Monitor history")).toBe(
      true
    );
    expect(DB_AHEAD_BANNER_MESSAGE).not.toMatch(RE_BANNED_BANNER_COPY);
    expect(DB_AHEAD_BANNER_MESSAGE.length).toBeLessThanOrEqual(110);
    expect(DB_AHEAD_BANNER_MESSAGE).toContain(
      "Your data was saved by a newer version of this app."
    );
  });

  it("renders the DB-ahead banner with an update-check action when the DB is ahead", async () => {
    const checkForUpdate = vi.fn(() => Promise.resolve());
    installRuntimeStatus(
      {
        agentMonitor: {
          kind: AgentMonitorRuntimeStatusKind.Failed,
          dbAhead: true,
          reason:
            "The local Agent Monitor database was created by a newer version.",
        },
      },
      { checkForUpdate }
    );
    render(<AgentMonitorDbAheadBanner />);
    await flushPoll();

    expect(screen.queryByText(DB_AHEAD_COPY)).not.toBeNull();
    const action = screen.getByRole("button", {
      name: CHECK_FOR_UPDATES_LABEL,
    });
    await act(async () => {
      action.click();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(checkForUpdate).toHaveBeenCalledTimes(1);
  });

  it("lets the message wrap and tones the severity mark, so neither the cause nor the severity is lost", async () => {
    installRuntimeStatus({
      agentMonitor: {
        kind: AgentMonitorRuntimeStatusKind.Failed,
        dbAhead: true,
        reason: "newer database",
      },
    });
    const { container } = render(<AgentMonitorDbAheadBanner />);
    await flushPoll();

    const message = screen.getByText(DB_AHEAD_COPY);
    expect(message.className).not.toContain("truncate");
    expect(message.className).toContain("min-w-0");

    const severityMark = container.querySelector("svg.lucide-triangle-alert");
    expect(severityMark).not.toBeNull();
    expect(severityMark?.getAttribute("class")).toContain(
      "text-[var(--destructive)]"
    );
    expect(severityMark?.getAttribute("aria-hidden")).toBe("true");
  });

  it("stops polling once a terminal DB-ahead verdict is observed", async () => {
    const getRuntimeStatus = installRuntimeStatus({
      agentMonitor: {
        kind: AgentMonitorRuntimeStatusKind.Failed,
        dbAhead: true,
        reason: "newer database",
      },
    });
    render(<AgentMonitorDbAheadBanner />);
    await flushPoll();
    expect(screen.queryByText(DB_AHEAD_COPY)).not.toBeNull();

    const callsAtLatch = getRuntimeStatus.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(getRuntimeStatus.mock.calls.length).toBe(callsAtLatch);
    expect(screen.queryByText(DB_AHEAD_COPY)).not.toBeNull();
  });

  it("renders nothing when the runtime is healthy (never lies about sync)", async () => {
    installRuntimeStatus({
      agentMonitor: {
        kind: AgentMonitorRuntimeStatusKind.Ready,
        dbAhead: false,
        reason: null,
      },
    });
    render(<AgentMonitorDbAheadBanner />);
    await flushPoll();

    expect(screen.queryByText(DB_AHEAD_COPY)).toBeNull();
  });

  it("renders nothing when a non-DB-ahead failure is reported", async () => {
    installRuntimeStatus({
      agentMonitor: {
        kind: AgentMonitorRuntimeStatusKind.Failed,
        dbAhead: false,
        reason: "The Agent Monitor could not start.",
      },
    });
    render(<AgentMonitorDbAheadBanner />);
    await flushPoll();

    expect(screen.queryByText(DB_AHEAD_COPY)).toBeNull();
  });

  it("renders nothing when the field is absent (older main process)", async () => {
    installRuntimeStatus({});
    render(<AgentMonitorDbAheadBanner />);
    await flushPoll();

    expect(screen.queryByText(DB_AHEAD_COPY)).toBeNull();
  });
});

describe("parseAgentMonitorStatus", () => {
  it("returns the DB-ahead status for a well-formed failed payload", () => {
    const parsed = parseAgentMonitorStatus({
      agentMonitor: {
        kind: AgentMonitorRuntimeStatusKind.Failed,
        dbAhead: true,
        reason: "newer database",
      },
    });
    expect(parsed).toEqual({
      kind: AgentMonitorRuntimeStatusKind.Failed,
      dbAhead: true,
      reason: "newer database",
    });
  });

  it("never honors dbAhead on a ready status", () => {
    const parsed = parseAgentMonitorStatus({
      agentMonitor: {
        kind: AgentMonitorRuntimeStatusKind.Ready,
        dbAhead: true,
        reason: "should be ignored",
      },
    });
    expect(parsed).toEqual({
      kind: AgentMonitorRuntimeStatusKind.Ready,
      dbAhead: false,
      reason: null,
    });
  });

  it("ISS-13909: carries inconsistentMigrationHistory on a failed status only", () => {
    const failed = parseAgentMonitorStatus({
      agentMonitor: {
        kind: AgentMonitorRuntimeStatusKind.Failed,
        dbAhead: false,
        reason: "inconsistent history",
        inconsistentMigrationHistory: true,
      },
    });
    expect(failed?.inconsistentMigrationHistory).toBe(true);
    const ready = parseAgentMonitorStatus({
      agentMonitor: {
        kind: AgentMonitorRuntimeStatusKind.Ready,
        dbAhead: false,
        reason: null,
        inconsistentMigrationHistory: true,
      },
    });
    expect(ready).not.toHaveProperty("inconsistentMigrationHistory");
  });

  it("returns null when the field is absent", () => {
    expect(parseAgentMonitorStatus({})).toBeNull();
  });

  it("returns null for an unknown/future kind", () => {
    expect(
      parseAgentMonitorStatus({ agentMonitor: { kind: "from_the_future" } })
    ).toBeNull();
  });

  it("returns null for a non-object agentMonitor entry", () => {
    expect(parseAgentMonitorStatus({ agentMonitor: "failed" })).toBeNull();
  });
});
