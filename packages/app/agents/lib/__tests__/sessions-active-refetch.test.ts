import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { createAgentSessionListItemFixture } from "@repo/app/agents/components/sessions/session-list-fixtures";
import { describe, expect, it } from "vitest";
import {
  hasActiveSessionRow,
  resolveSessionsActiveRefetchInterval,
  SESSIONS_ACTIVE_ROW_REFETCH_ERROR_BACKOFF_MS,
  SESSIONS_ACTIVE_ROW_REFETCH_INTERVAL_MS,
  SESSIONS_SUMMARY_ACTIVE_REFETCH_INTERVAL_MS,
} from "../sessions-active-refetch";

const NOW = new Date("2026-08-24T12:00:00.000Z");

function runningRow() {
  return createAgentSessionListItemFixture({
    awaitingInputSince: null,
    endedAt: null,
    id: "running",
    lastActivityAt: new Date("2026-08-24T11:59:00.000Z"),
    startedAt: new Date("2026-08-24T11:00:00.000Z"),
    status: SESSION_STATUS.ACTIVE,
  });
}

function terminalRow() {
  return createAgentSessionListItemFixture({
    awaitingInputSince: null,
    endedAt: new Date("2026-08-24T10:00:00.000Z"),
    id: "terminal",
    lastActivityAt: new Date("2026-08-24T10:00:00.000Z"),
    startedAt: new Date("2026-08-24T09:00:00.000Z"),
    status: SESSION_STATUS.INACTIVE,
  });
}

function staleRow() {
  return createAgentSessionListItemFixture({
    awaitingInputSince: null,
    endedAt: null,
    id: "stale",
    lastActivityAt: new Date("2026-08-22T12:00:00.000Z"),
    startedAt: new Date("2026-08-22T11:00:00.000Z"),
    status: SESSION_STATUS.ACTIVE,
  });
}

function waitingRow() {
  return createAgentSessionListItemFixture({
    awaitingInputSince: new Date("2026-08-24T11:30:00.000Z"),
    endedAt: null,
    id: "waiting",
    lastActivityAt: new Date("2026-08-24T11:59:00.000Z"),
    startedAt: new Date("2026-08-24T11:00:00.000Z"),
    status: SESSION_STATUS.ACTIVE,
  });
}

describe("hasActiveSessionRow", () => {
  it("finds a running row among terminal ones", () => {
    expect(hasActiveSessionRow([terminalRow(), runningRow()], NOW)).toBe(true);
  });

  it("is false for a page of terminal rows", () => {
    expect(hasActiveSessionRow([terminalRow(), terminalRow()], NOW)).toBe(
      false
    );
  });

  it("ISS-10364: is true for a stored-active row that has gone stale — the staleness fold that used to exclude it is retired", () => {
    expect(hasActiveSessionRow([staleRow()], NOW)).toBe(true);
  });

  it("is false for a row awaiting human input", () => {
    expect(hasActiveSessionRow([waitingRow()], NOW)).toBe(false);
  });

  it("is false for an absent page", () => {
    expect(hasActiveSessionRow(undefined, NOW)).toBe(false);
    expect(hasActiveSessionRow([], NOW)).toBe(false);
  });
});

describe("resolveSessionsActiveRefetchInterval", () => {
  it("polls while a running row is on the page", () => {
    expect(
      resolveSessionsActiveRefetchInterval({
        enabled: true,
        items: [terminalRow(), runningRow()],
        now: NOW,
      })
    ).toBe(30_000);
  });

  it("does not poll when no row is running", () => {
    expect(
      resolveSessionsActiveRefetchInterval({
        enabled: true,
        items: [terminalRow(), terminalRow()],
        now: NOW,
      })
    ).toBe(false);
  });

  it("does not poll for a row awaiting human input", () => {
    expect(
      resolveSessionsActiveRefetchInterval({
        enabled: true,
        items: [waitingRow()],
        now: NOW,
      })
    ).toBe(false);
    expect(
      resolveSessionsActiveRefetchInterval({
        enabled: true,
        items: [runningRow()],
        now: NOW,
      })
    ).toBe(30_000);
  });

  it("ISS-10364: polls for a stale row — a real cost of the ruling, since a long-silent run now polls until the tab closes", () => {
    expect(
      resolveSessionsActiveRefetchInterval({
        enabled: true,
        items: [staleRow()],
        now: NOW,
      })
    ).toBe(30_000);
  });

  it("does not poll with the flag off, even with a running row", () => {
    expect(
      resolveSessionsActiveRefetchInterval({
        enabled: false,
        items: [runningRow()],
        now: NOW,
      })
    ).toBe(false);
  });

  it("publishes a 30-second cadence", () => {
    expect(SESSIONS_ACTIVE_ROW_REFETCH_INTERVAL_MS).toBe(30_000);
  });

  it("publishes a 2-minute summary fallback cadence", () => {
    expect(SESSIONS_SUMMARY_ACTIVE_REFETCH_INTERVAL_MS).toBe(120_000);
  });

  it("uses the caller's cadence for a healthy read and keeps the gates", () => {
    const base = {
      enabled: true,
      intervalMs: SESSIONS_SUMMARY_ACTIVE_REFETCH_INTERVAL_MS,
      now: NOW,
    };
    expect(
      resolveSessionsActiveRefetchInterval({
        ...base,
        items: [runningRow()],
        status: "success",
      })
    ).toBe(SESSIONS_SUMMARY_ACTIVE_REFETCH_INTERVAL_MS);
    expect(
      resolveSessionsActiveRefetchInterval({
        ...base,
        items: [runningRow()],
        status: "error",
      })
    ).toBe(SESSIONS_ACTIVE_ROW_REFETCH_ERROR_BACKOFF_MS);
    expect(
      resolveSessionsActiveRefetchInterval({
        ...base,
        items: [terminalRow()],
        status: "success",
      })
    ).toBe(false);
    expect(
      resolveSessionsActiveRefetchInterval({
        ...base,
        enabled: false,
        items: [runningRow()],
        status: "success",
      })
    ).toBe(false);
  });

  it("backs off, and does not stop, once the read is failing", () => {
    expect(
      resolveSessionsActiveRefetchInterval({
        enabled: true,
        items: [runningRow()],
        now: NOW,
        status: "error",
      })
    ).toBe(SESSIONS_ACTIVE_ROW_REFETCH_ERROR_BACKOFF_MS);
    expect(
      resolveSessionsActiveRefetchInterval({
        enabled: true,
        items: [runningRow()],
        now: NOW,
        status: "success",
      })
    ).toBe(SESSIONS_ACTIVE_ROW_REFETCH_INTERVAL_MS);
  });

  it("schedules nothing for a failing read with no running row", () => {
    expect(
      resolveSessionsActiveRefetchInterval({
        enabled: true,
        items: [terminalRow()],
        now: NOW,
        status: "error",
      })
    ).toBe(false);
  });

  it("does not poll with the flag off, even on a failing read", () => {
    expect(
      resolveSessionsActiveRefetchInterval({
        enabled: false,
        items: [runningRow()],
        now: NOW,
        status: "error",
      })
    ).toBe(false);
  });

  it("publishes a backoff strictly slower than the healthy cadence", () => {
    expect(SESSIONS_ACTIVE_ROW_REFETCH_ERROR_BACKOFF_MS).toBe(300_000);
    expect(SESSIONS_ACTIVE_ROW_REFETCH_ERROR_BACKOFF_MS).toBeGreaterThan(
      SESSIONS_ACTIVE_ROW_REFETCH_INTERVAL_MS
    );
  });
});
