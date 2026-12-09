import { log } from "@repo/observability/log";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  RequestPhase,
  recordRequestAuthPhase,
  runWithRequestSpanAttribution,
  timeRequestPhase,
} from "@/lib/observability/request-span-attribution";
import {
  logRequestCompleted,
  REQUEST_COMPLETED_EVENT,
} from "@/lib/route-utils";

vi.mock("@repo/observability/log", () => ({
  log: {
    error: vi.fn(),
    flush: vi.fn(async () => undefined),
    info: vi.fn(),
    warn: vi.fn(),
  },
}));
vi.mock("@vercel/functions", () => ({ waitUntil: vi.fn() }));

const REQUEST = new Request("https://api.test/branches", { method: "GET" });

let clockMs = 0;

function spend(ms: number): () => Promise<void> {
  return () => {
    clockMs += ms;
    return Promise.resolve();
  };
}

function emittedFields(): Record<string, unknown> {
  const call = vi
    .mocked(log.info)
    .mock.calls.find(([message]) => message === REQUEST_COMPLETED_EVENT);
  return (call?.[1] ?? {}) as Record<string, unknown>;
}

async function emitAfter(work: () => Promise<void>): Promise<void> {
  await runWithRequestSpanAttribution(async () => {
    const startMs = globalThis.performance.now();
    await work();
    logRequestCompleted(REQUEST, startMs, 200, undefined, undefined);
  });
}

describe("ISS-13152 request phase durations on request_completed", () => {
  beforeEach(() => {
    clockMs = 1000;
    vi.spyOn(globalThis.performance, "now").mockImplementation(() => clockMs);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("sums every interval of a phase, floors each total, and keeps the phases apart", async () => {
    await emitAfter(async () => {
      await timeRequestPhase(RequestPhase.Sql, spend(10.6));
      clockMs += 3;
      await timeRequestPhase(RequestPhase.Sql, spend(20.7));
      await timeRequestPhase(RequestPhase.Hydration, spend(5.9));
    });

    const fields = emittedFields();
    expect(fields).toMatchObject({
      sql_duration_ms: 31,
      sql_attempt_count: 2,
      hydration_duration_ms: 5,
      duration_ms: 40,
    });
    expect(fields).not.toHaveProperty("invalid_duration_fields");
  });

  it("records an interval whose work threw, and rethrows", async () => {
    const failure = new Error("statement cancelled");
    await emitAfter(async () => {
      await expect(
        timeRequestPhase(RequestPhase.Sql, () => {
          clockMs += 12;
          return Promise.reject(failure);
        })
      ).rejects.toBe(failure);
    });

    expect(emittedFields()).toMatchObject({
      sql_duration_ms: 12,
      sql_attempt_count: 1,
    });
  });

  it.each([
    ["not a number", Number.NaN],
    ["infinite", Number.POSITIVE_INFINITY],
    ["negative", 995],
  ])(
    "omits a phase whose interval is %s, names it, and keeps the valid sibling",
    async (_case, endClockMs) => {
      await emitAfter(async () => {
        await timeRequestPhase(RequestPhase.Sql, () => {
          clockMs = endClockMs;
          return Promise.resolve();
        });
        clockMs = 1100;
        await timeRequestPhase(RequestPhase.Hydration, spend(7));
      });

      const fields = emittedFields();
      expect(fields).not.toHaveProperty("sql_duration_ms");
      expect(fields).toHaveProperty("sql_attempt_count", 1);
      expect(fields).toHaveProperty("hydration_duration_ms", 7);
      expect(fields).toHaveProperty(
        "invalid_duration_fields",
        RequestPhase.Sql
      );
    }
  );

  it("keeps a phase unknown once an interval was invalid, even after a valid one", async () => {
    await emitAfter(async () => {
      await timeRequestPhase(RequestPhase.Hydration, () => {
        clockMs = Number.NaN;
        return Promise.resolve();
      });
      clockMs = 1100;
      await timeRequestPhase(RequestPhase.Hydration, spend(50));
    });

    const fields = emittedFields();
    expect(fields).not.toHaveProperty("hydration_duration_ms");
    expect(fields).not.toHaveProperty("sql_attempt_count");
    expect(fields).toHaveProperty(
      "invalid_duration_fields",
      RequestPhase.Hydration
    );
  });

  it("records the auth phase from the scope's opening, apart from a timed phase", async () => {
    await emitAfter(async () => {
      clockMs += 6.5;
      recordRequestAuthPhase();
      await timeRequestPhase(RequestPhase.Snapshot, spend(30.2));
    });

    const fields = emittedFields();
    expect(fields).toMatchObject({
      auth_duration_ms: 6,
      snapshot_duration_ms: 30,
      duration_ms: 37,
    });
    expect(fields).not.toHaveProperty("metric_facts_duration_ms");
    expect(fields).not.toHaveProperty("attributed_session_cost_duration_ms");
  });

  it("gives each of two phases awaited together its own time, the longer one included", async () => {
    let endMetricFacts: () => void = () => undefined;
    let endAttributedSessionCost: () => void = () => undefined;
    await emitAfter(async () => {
      const metricFacts = timeRequestPhase(
        RequestPhase.MetricFacts,
        () =>
          new Promise<void>((resolve) => {
            endMetricFacts = resolve;
          })
      );
      const attributedSessionCost = timeRequestPhase(
        RequestPhase.AttributedSessionCost,
        () =>
          new Promise<void>((resolve) => {
            endAttributedSessionCost = resolve;
          })
      );
      clockMs += 12.4;
      endMetricFacts();
      await metricFacts;
      clockMs += 30.5;
      endAttributedSessionCost();
      await attributedSessionCost;
    });

    expect(emittedFields()).toMatchObject({
      metric_facts_duration_ms: 12,
      attributed_session_cost_duration_ms: 42,
      duration_ms: 43,
    });
  });

  it("carries no phase field when no phase ran", async () => {
    await emitAfter(spend(9));

    const fields = emittedFields();
    expect(fields).toHaveProperty("duration_ms", 9);
    expect(fields).not.toHaveProperty("sql_duration_ms");
    expect(fields).not.toHaveProperty("sql_attempt_count");
    expect(fields).not.toHaveProperty("hydration_duration_ms");
    expect(fields).not.toHaveProperty("auth_duration_ms");
    expect(fields).not.toHaveProperty("attributed_session_cost_duration_ms");
    expect(fields).not.toHaveProperty("invalid_duration_fields");
  });

  it("runs the work and records nothing outside a request scope", async () => {
    await expect(
      timeRequestPhase(RequestPhase.Sql, () => Promise.resolve("rows"))
    ).resolves.toBe("rows");

    await emitAfter(spend(1));
    expect(emittedFields()).not.toHaveProperty("sql_duration_ms");
  });
});
