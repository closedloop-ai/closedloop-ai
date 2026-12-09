import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  withDb: vi.fn(),
}));

vi.mock("@repo/database", () => ({
  withDb: mocks.withDb,
}));

import {
  installRowStore,
  ORG,
  PINNED_NOW_MS,
  SLUG,
  sessionRows,
  sessionUuid,
  type UsageRowFixture,
} from "@/__tests__/support/agent-components/token-trend-row-store.test-db";
import { analyticsService } from "../analytics-service";
import {
  DEFAULT_TOKEN_TREND_LOOKBACK_DAYS,
  MAX_TOKEN_TREND_USAGE_ROWS,
} from "../analytics-validators";

const MS_PER_DAY = 24 * 60 * 60 * 1000;

const BRANCHES_PER_SESSION = 3;

const HEAD_SESSIONS = (MAX_TOKEN_TREND_USAGE_ROWS - 2) / BRANCHES_PER_SESSION;

const BOUNDARY_SESSION = sessionUuid(1_000_001);
const TAIL_SESSION = sessionUuid(1_000_002);
const TIE_SESSION_A = sessionUuid(2_000_001);
const TIE_SESSION_B = sessionUuid(2_000_002);

function install(rows: UsageRowFixture[]) {
  return installRowStore(mocks.withDb, rows);
}

function aboveCeilingRows(): UsageRowFixture[] {
  const rows: UsageRowFixture[] = [];
  for (let index = 0; index < HEAD_SESSIONS; index++) {
    rows.push(
      ...sessionRows(
        sessionUuid(index),
        new Date(PINNED_NOW_MS - index * 1000),
        BRANCHES_PER_SESSION
      )
    );
  }
  rows.push(
    ...sessionRows(
      BOUNDARY_SESSION,
      new Date(PINNED_NOW_MS - HEAD_SESSIONS * 1000),
      BRANCHES_PER_SESSION
    ),
    ...sessionRows(
      TAIL_SESSION,
      new Date(PINNED_NOW_MS - (HEAD_SESSIONS + 1) * 1000),
      BRANCHES_PER_SESSION
    )
  );
  return rows;
}

describe("ISS-6887 — the row ceiling never splits a session", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date(PINNED_NOW_MS));
  });
  afterEach(() => vi.useRealTimers());

  it("reports the complete invocation total for the session astride the ceiling", async () => {
    install(aboveCeilingRows());

    const result = await analyticsService.fetchTokenTrend(ORG, SLUG, {});

    const boundary = result?.points.find(
      (point) => point.sessionId === BOUNDARY_SESSION
    );
    expect(boundary?.componentInvocations).toBe(BRANCHES_PER_SESSION);
  });

  it("still drops the sessions below the ceiling rather than raising it", async () => {
    install(aboveCeilingRows());

    const result = await analyticsService.fetchTokenTrend(ORG, SLUG, {});

    expect(
      result?.points.some((point) => point.sessionId === TAIL_SESSION)
    ).toBe(false);
  });

  it("states truncation on the response when the ceiling bound", async () => {
    install(aboveCeilingRows());

    const result = await analyticsService.fetchTokenTrend(ORG, SLUG, {});

    expect(result?.truncated).toBe(true);
  });

  it("omits truncation when the read fit under the ceiling", async () => {
    install(sessionRows("session-small", new Date(PINNED_NOW_MS), 3));

    const result = await analyticsService.fetchTokenTrend(ORG, SLUG, {});

    expect(result?.points).toHaveLength(1);
    expect(result?.truncated).toBeUndefined();
    expect("truncated" in (result ?? {})).toBe(false);
  });

  it("keeps a page one row short of the ceiling whole and unflagged", async () => {
    const rows: UsageRowFixture[] = [];
    const shortBranches = 4;
    const sessions = MAX_TOKEN_TREND_USAGE_ROWS / shortBranches - 1;
    for (let index = 0; index < sessions; index++) {
      rows.push(
        ...sessionRows(
          sessionUuid(index),
          new Date(PINNED_NOW_MS - index * 1000),
          shortBranches
        )
      );
    }
    rows.push(
      ...sessionRows(
        sessionUuid(sessions),
        new Date(PINNED_NOW_MS - sessions * 1000),
        shortBranches - 1
      )
    );
    install(rows);

    const result = await analyticsService.fetchTokenTrend(ORG, SLUG, {});

    expect(result?.truncated).toBeUndefined();
    expect(result?.points).toHaveLength(sessions + 1);
  });

  it("keeps a page that exactly fills the ceiling whole and unflagged", async () => {
    const rows: UsageRowFixture[] = [];
    const exactBranches = 4;
    const sessions = MAX_TOKEN_TREND_USAGE_ROWS / exactBranches;
    for (let index = 0; index < sessions; index++) {
      rows.push(
        ...sessionRows(
          sessionUuid(index),
          new Date(PINNED_NOW_MS - index * 1000),
          exactBranches
        )
      );
    }
    install(rows);

    const result = await analyticsService.fetchTokenTrend(ORG, SLUG, {});

    expect(result?.truncated).toBeUndefined();
    expect(result?.points).toHaveLength(sessions);
  });

  it("keeps the next session out when the ceiling lands exactly at a session end", async () => {
    const rows: UsageRowFixture[] = [];
    const branches = 4;
    const sessions = MAX_TOKEN_TREND_USAGE_ROWS / branches;
    for (let index = 0; index < sessions; index++) {
      rows.push(
        ...sessionRows(
          sessionUuid(index),
          new Date(PINNED_NOW_MS - index * 1000),
          branches
        )
      );
    }
    rows.push(
      ...sessionRows(
        TAIL_SESSION,
        new Date(PINNED_NOW_MS - sessions * 1000),
        branches
      )
    );
    install(rows);

    const result = await analyticsService.fetchTokenTrend(ORG, SLUG, {});

    expect(
      result?.points.some((point) => point.sessionId === TAIL_SESSION)
    ).toBe(false);
    expect(result?.points).toHaveLength(sessions);
    expect(result?.truncated).toBe(true);
  });

  it("keeps a boundary session whose own rows exactly fill the ceiling", async () => {
    install([
      ...sessionRows(sessionUuid(0), new Date(PINNED_NOW_MS), 2),
      ...sessionRows(
        BOUNDARY_SESSION,
        new Date(PINNED_NOW_MS - 1000),
        MAX_TOKEN_TREND_USAGE_ROWS
      ),
    ]);

    const result = await analyticsService.fetchTokenTrend(ORG, SLUG, {});

    const boundary = result?.points.find(
      (point) => point.sessionId === BOUNDARY_SESSION
    );
    expect(boundary?.componentInvocations).toBe(MAX_TOKEN_TREND_USAGE_ROWS);
  });

  it("bisects neither of two sessions that started in the same instant", async () => {
    const rows: UsageRowFixture[] = [];
    const headBranches = 4;
    const headSessions = (MAX_TOKEN_TREND_USAGE_ROWS - 4) / headBranches;
    for (let index = 0; index < headSessions; index++) {
      rows.push(
        ...sessionRows(
          sessionUuid(index),
          new Date(PINNED_NOW_MS - index * 1000),
          headBranches
        )
      );
    }
    const tieStartedAt = new Date(PINNED_NOW_MS - headSessions * 1000);
    rows.push(
      ...sessionRows(
        TIE_SESSION_A,
        tieStartedAt,
        BRANCHES_PER_SESSION,
        (branch) => `tie-row-${branch * 2}`
      ),
      ...sessionRows(
        TIE_SESSION_B,
        tieStartedAt,
        BRANCHES_PER_SESSION,
        (branch) => `tie-row-${branch * 2 + 1}`
      )
    );
    install(rows);

    const result = await analyticsService.fetchTokenTrend(ORG, SLUG, {});

    const invocationsOf = (sessionId: string) =>
      result?.points.find((point) => point.sessionId === sessionId)
        ?.componentInvocations;
    expect(invocationsOf(TIE_SESSION_A)).toBe(BRANCHES_PER_SESSION);
    expect(invocationsOf(TIE_SESSION_B)).toBe(BRANCHES_PER_SESSION);
  });

  it("scopes the boundary aggregate by exactly the first read's predicate", async () => {
    const store = install(aboveCeilingRows());

    await analyticsService.fetchTokenTrend(ORG, SLUG, { userId: "user-42" });

    expect(store.calls.map((call) => call.method)).toEqual([
      "findMany",
      "groupBy",
      "findFirst",
    ]);
    const [first, second, third] = store.calls;
    expect(second?.args.where).toEqual({
      ...first?.args.where,
      agentSessionId: BOUNDARY_SESSION,
    });
    expect(first?.args.where).not.toHaveProperty("agentSessionId");
    expect(second?.args).toMatchObject({
      by: ["componentKey"],
      _sum: { invocationCount: true, errorCount: true },
    });
    expect(third?.args.where).toEqual({
      ...first?.args.where,
      AND: [expect.objectContaining({ OR: expect.any(Array) })],
    });
  });

  it("sums a session larger than the ceiling instead of dropping it", async () => {
    install(
      sessionRows(
        BOUNDARY_SESSION,
        new Date(PINNED_NOW_MS),
        MAX_TOKEN_TREND_USAGE_ROWS + 1
      )
    );

    const result = await analyticsService.fetchTokenTrend(ORG, SLUG, {});

    expect(result?.points).toHaveLength(1);
    expect(result?.points[0]?.componentInvocations).toBe(
      MAX_TOKEN_TREND_USAGE_ROWS + 1
    );
    expect(result?.truncated).toBeUndefined();
    expect(result?.nextCursor).toBeUndefined();
  });

  it("does not claim truncation when the window's LAST session straddles the ceiling", async () => {
    const head = 10;
    const store = install([
      ...Array.from({ length: head }, (_unused, index) =>
        sessionRows(
          sessionUuid(index),
          new Date(PINNED_NOW_MS - index * 1000),
          1
        )
      ).flat(),
      ...sessionRows(
        BOUNDARY_SESSION,
        new Date(PINNED_NOW_MS - head * 1000),
        MAX_TOKEN_TREND_USAGE_ROWS
      ),
    ]);

    const result = await analyticsService.fetchTokenTrend(ORG, SLUG, {});

    expect(store.calls.map((call) => call.method)).toEqual([
      "findMany",
      "groupBy",
      "findFirst",
    ]);
    expect(result?.points).toHaveLength(head + 1);
    expect(result?.truncated).toBeUndefined();
    expect(result?.nextCursor).toBeUndefined();
  });

  it("bounds the read one probe row past the ceiling, in contiguity order", async () => {
    const store = install([]);

    await analyticsService.fetchTokenTrend(ORG, SLUG, {});

    expect(MAX_TOKEN_TREND_USAGE_ROWS).toBe(20_000);
    const probe = store.calls[0];
    expect(probe?.method).toBe("findMany");
    expect(probe?.method === "findMany" && probe.args.take).toBe(
      MAX_TOKEN_TREND_USAGE_ROWS + 1
    );
    expect(probe?.method === "findMany" && probe.args.orderBy).toEqual([
      { session: { sessionStartedAt: "desc" } },
      { agentSessionId: "asc" },
      { id: "asc" },
    ]);
  });
});

describe("ISS-6887 — the applied window is stated on the response", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date(PINNED_NOW_MS));
  });
  afterEach(() => vi.useRealTimers());

  it("names the defaulted lookback a param-less caller never asked for", async () => {
    install(sessionRows("session-small", new Date(PINNED_NOW_MS), 3));

    const result = await analyticsService.fetchTokenTrend(ORG, SLUG, {});

    expect(result?.appliedWindow?.since).toBe(
      new Date(
        PINNED_NOW_MS - DEFAULT_TOKEN_TREND_LOOKBACK_DAYS * MS_PER_DAY
      ).toISOString()
    );
    expect(result?.appliedWindow?.until).toBeUndefined();
  });

  it("echoes an explicit window verbatim, including its upper bound", async () => {
    install([]);

    const result = await analyticsService.fetchTokenTrend(ORG, SLUG, {
      since: "2026-01-01T00:00:00Z",
      until: "2026-02-01T00:00:00Z",
    });

    expect(result?.appliedWindow).toEqual({
      since: "2026-01-01T00:00:00.000Z",
      until: "2026-02-01T00:00:00.000Z",
    });
  });
});
