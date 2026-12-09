import {
  LEGACY_WAITING_WIRE_STATUS,
  SESSION_STATUS,
} from "@repo/api/src/types/session-status";
import { describe, expect, it, vi } from "vitest";
import {
  maybeReopenTerminalSession,
  type ReopenInput,
  shouldReopenSession,
} from "./session-reopen";
import { projectDisplayedSessionStatus } from "./session-status-projection";

const T1 = new Date("2026-07-20T10:00:00.000Z");
const T2 = new Date("2026-07-20T11:00:00.000Z");
const T_PAST_STALE_CUTOFF = new Date("2026-07-30T00:00:00.000Z");

describe("shouldReopenSession", () => {
  function input(overrides: Partial<ReopenInput> = {}): ReopenInput {
    return {
      persistedStatus: SESSION_STATUS.INACTIVE,
      incomingStatus: SESSION_STATUS.ACTIVE,
      maxEventCreatedAt: T2,
      persistedSessionEndedAt: T1,
      ...overrides,
    };
  }

  it("fires when a strictly newer event exists beyond the persisted endedAt", () => {
    expect(shouldReopenSession(input())).toBe(true);
  });

  it("fires for an incoming waiting status", () => {
    expect(
      shouldReopenSession(input({ incomingStatus: LEGACY_WAITING_WIRE_STATUS }))
    ).toBe(true);
  });

  it("fires when the persisted status is inactive (ISS-4586 canonical terminal-not-failed)", () => {
    expect(
      shouldReopenSession(input({ persistedStatus: SESSION_STATUS.INACTIVE }))
    ).toBe(true);
  });

  it("denies when maxEventCreatedAt is null (no events)", () => {
    expect(shouldReopenSession(input({ maxEventCreatedAt: null }))).toBe(false);
  });

  it("denies when persistedSessionEndedAt is null (never ended)", () => {
    expect(shouldReopenSession(input({ persistedSessionEndedAt: null }))).toBe(
      false
    );
  });

  it("denies when timestamps are equal", () => {
    expect(
      shouldReopenSession(
        input({ maxEventCreatedAt: T1, persistedSessionEndedAt: T1 })
      )
    ).toBe(false);
  });

  it("denies when maxEventCreatedAt is older than persistedSessionEndedAt", () => {
    expect(
      shouldReopenSession(
        input({ maxEventCreatedAt: T1, persistedSessionEndedAt: T2 })
      )
    ).toBe(false);
  });

  it("denies when there is no stored row at all (the create arm)", () => {
    expect(shouldReopenSession(input({ persistedStatus: null }))).toBe(false);
  });

  it("denies an active row — there is nothing to reopen", () => {
    expect(
      shouldReopenSession(input({ persistedStatus: SESSION_STATUS.ACTIVE }))
    ).toBe(false);
  });

  it("REOPENS a failed run when genuinely newer activity arrives", () => {
    expect(
      shouldReopenSession(input({ persistedStatus: SESSION_STATUS.ERROR }))
    ).toBe(true);
  });

  it("still refuses a failed run without newer activity", () => {
    expect(
      shouldReopenSession(
        input({
          persistedStatus: SESSION_STATUS.ERROR,
          maxEventCreatedAt: T1,
          persistedSessionEndedAt: T1,
        })
      )
    ).toBe(false);
    expect(
      shouldReopenSession(
        input({
          persistedStatus: SESSION_STATUS.ERROR,
          maxEventCreatedAt: null,
        })
      )
    ).toBe(false);
  });

  it("refuses a failed run when the incoming status is itself terminal", () => {
    expect(
      shouldReopenSession(
        input({
          persistedStatus: SESSION_STATUS.ERROR,
          incomingStatus: SESSION_STATUS.INACTIVE,
        })
      )
    ).toBe(false);
  });

  it("denies when incoming status is an unknown non-terminal value", () => {
    expect(shouldReopenSession(input({ incomingStatus: "failed" }))).toBe(
      false
    );
  });

  it("denies when incoming status is terminal (completed)", () => {
    expect(shouldReopenSession(input({ incomingStatus: "completed" }))).toBe(
      false
    );
  });

  it("denies when incoming status is terminal (error)", () => {
    expect(
      shouldReopenSession(input({ incomingStatus: SESSION_STATUS.ERROR }))
    ).toBe(false);
  });

  it("denies when incoming status is terminal (abandoned)", () => {
    expect(
      shouldReopenSession(input({ incomingStatus: SESSION_STATUS.INACTIVE }))
    ).toBe(false);
  });
});

describe("maybeReopenTerminalSession", () => {
  function buildTx() {
    return {
      artifact: { update: vi.fn().mockResolvedValue({}) },
      sessionDetail: { update: vi.fn().mockResolvedValue({}) },
    };
  }

  it("updates artifact status and forces sessionEndedAt null on reopen", async () => {
    const tx = buildTx();
    const awaitingSince = new Date("2026-07-20T10:30:00.000Z");

    await maybeReopenTerminalSession(
      tx as never,
      {
        persistedStatus: SESSION_STATUS.INACTIVE,
        incomingStatus: SESSION_STATUS.ACTIVE,
        maxEventCreatedAt: T2,
        persistedSessionEndedAt: T1,
      },
      {
        artifactId: "art-1",
        incomingStatus: SESSION_STATUS.ACTIVE,
        incomingAwaitingInputSince: awaitingSince,
      }
    );

    expect(tx.artifact.update).toHaveBeenCalledWith({
      where: { id: "art-1" },
      data: { status: SESSION_STATUS.ACTIVE },
      select: { id: true },
    });
    expect(tx.sessionDetail.update).toHaveBeenCalledWith({
      where: { artifactId: "art-1" },
      data: {
        sessionEndedAt: null,
        endsWithError: null,
        awaitingInputSince: awaitingSince,
      },
      select: { artifactId: true },
    });
  });

  it("persists an incoming waiting status as active while preserving awaitingInputSince", async () => {
    const tx = buildTx();
    const awaitingSince = new Date("2026-07-20T10:45:00.000Z");

    await maybeReopenTerminalSession(
      tx as never,
      {
        persistedStatus: SESSION_STATUS.INACTIVE,
        incomingStatus: LEGACY_WAITING_WIRE_STATUS,
        maxEventCreatedAt: T2,
        persistedSessionEndedAt: T1,
      },
      {
        artifactId: "art-waiting",
        incomingStatus: LEGACY_WAITING_WIRE_STATUS,
        incomingAwaitingInputSince: awaitingSince,
      }
    );

    expect(tx.artifact.update).toHaveBeenCalledWith({
      where: { id: "art-waiting" },
      data: { status: SESSION_STATUS.ACTIVE },
      select: { id: true },
    });
    expect(tx.sessionDetail.update).toHaveBeenCalledWith({
      where: { artifactId: "art-waiting" },
      data: {
        sessionEndedAt: null,
        endsWithError: null,
        awaitingInputSince: awaitingSince,
      },
      select: { artifactId: true },
    });
  });

  it("restores null awaitingInputSince when a non-waiting incoming value is null", async () => {
    const tx = buildTx();

    await maybeReopenTerminalSession(
      tx as never,
      {
        persistedStatus: SESSION_STATUS.INACTIVE,
        incomingStatus: SESSION_STATUS.ACTIVE,
        maxEventCreatedAt: T2,
        persistedSessionEndedAt: T1,
      },
      {
        artifactId: "art-2",
        incomingStatus: SESSION_STATUS.ACTIVE,
        incomingAwaitingInputSince: null,
      }
    );

    expect(tx.sessionDetail.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ awaitingInputSince: null }),
      })
    );
  });

  it("synthesizes an awaiting-input anchor when an incoming waiting status omits awaitingInputSince", async () => {
    const tx = buildTx();

    await maybeReopenTerminalSession(
      tx as never,
      {
        persistedStatus: SESSION_STATUS.INACTIVE,
        incomingStatus: LEGACY_WAITING_WIRE_STATUS,
        maxEventCreatedAt: T2,
        persistedSessionEndedAt: T1,
      },
      {
        artifactId: "art-waiting-no-anchor",
        incomingStatus: LEGACY_WAITING_WIRE_STATUS,
        incomingAwaitingInputSince: null,
      }
    );

    expect(tx.artifact.update).toHaveBeenCalledWith({
      where: { id: "art-waiting-no-anchor" },
      data: { status: SESSION_STATUS.ACTIVE },
      select: { id: true },
    });
    expect(tx.sessionDetail.update).toHaveBeenCalledWith({
      where: { artifactId: "art-waiting-no-anchor" },
      data: {
        sessionEndedAt: null,
        endsWithError: null,
        awaitingInputSince: T2,
      },
      select: { artifactId: true },
    });

    expect(
      projectDisplayedSessionStatus(
        {
          status: SESSION_STATUS.ACTIVE,
          awaitingInputSince: T2,
          sessionEndedAt: null,
          lastActivityAt: T2,
        },
        T_PAST_STALE_CUTOFF
      )
    ).toBe(SESSION_STATUS.ACTIVE);
  });

  it("does not write when the predicate denies", async () => {
    const tx = buildTx();

    await maybeReopenTerminalSession(
      tx as never,
      {
        persistedStatus: SESSION_STATUS.ERROR,
        incomingStatus: SESSION_STATUS.ACTIVE,
        maxEventCreatedAt: null,
        persistedSessionEndedAt: T1,
      },
      {
        artifactId: "art-3",
        incomingStatus: SESSION_STATUS.ACTIVE,
        incomingAwaitingInputSince: null,
      }
    );

    expect(tx.artifact.update).not.toHaveBeenCalled();
    expect(tx.sessionDetail.update).not.toHaveBeenCalled();
  });
});
