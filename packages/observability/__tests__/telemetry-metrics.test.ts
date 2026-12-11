import { afterEach, describe, expect, expectTypeOf, it, vi } from "vitest";
import { log } from "../log";
import type { ProtocolMetric } from "../telemetry/metrics";
import {
  ConnectionState,
  emitDbPoolMetric,
  emitProtocolMetric,
} from "../telemetry/metrics";
import { Origin } from "../telemetry/origin";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("emitProtocolMetric — connection_state_count", () => {
  it("emits state as top-level field with _telemetryMetric marker", () => {
    const spy = vi.spyOn(log, "info");
    emitProtocolMetric({
      metric: "connection_state_count",
      state: ConnectionState.Online,
      count: 1,
      computeTargetId: "ct_test",
      gatewaySessionId: "sess_test",
      timestamp: "2026-04-20T00:00:00.000Z",
    });
    const capturedArg = spy.mock.calls.at(-1)?.[0] as string;
    const parsed = JSON.parse(capturedArg);
    expect(parsed.state).toBe(ConnectionState.Online);
    expect(parsed._telemetryMetric).toBe(true);
    expect(parsed.metric).toBe("connection_state_count");
    expect(parsed.computeTargetId).toBe("ct_test");
  });
});

describe("ProtocolMetric type-level cardinality", () => {
  it("compiles", () => {
    expectTypeOf({
      metric: "connection_state_count" as const,
      state: ConnectionState.Online,
      count: 1 as const,
      computeTargetId: "x",
      timestamp: "t",
    }).toMatchTypeOf<ProtocolMetric>();

    const _a: ProtocolMetric = {
      metric: "connection_state_count",
      // @ts-expect-error — "invalid" is not assignable to ConnectionState
      state: "invalid",
      count: 1,
    };

    // @ts-expect-error — state is required on the connection_state_count arm
    const _b: ProtocolMetric = {
      metric: "connection_state_count",
      count: 1,
    };

    const _c: ProtocolMetric = {
      metric: "connection_churn_rate",
      // @ts-expect-error — state is not a valid field on non-connection_state_count arms
      state: ConnectionState.Online,
    };
  });
});

const DATADOG_COMPUTE_PATHS = ["metric", "origin", "value"] as const;

describe("emitted payload carries the attributes the Datadog rules read", () => {
  it.each([
    {
      metric: "db_pool_acquire_wait",
      emit: () =>
        emitDbPoolMetric({
          metric: "db_pool_acquire_wait",
          origin: Origin.Api,
          value: 0.5,
          saturated: false,
          permitQueued: false,
          unreachable: false,
          poolMax: 10,
          waitingCount: 0,
          inUse: 1,
          idle: 9,
          total: 10,
        }),
    },
  ])(
    "$metric ships metric/origin/value as top-level JSON attributes",
    ({ emit, metric }) => {
      const spy = vi.spyOn(log, "info");

      emit();

      expect(spy).toHaveBeenCalledTimes(1);
      const [message, ...rest] = spy.mock.calls[0];
      expect(rest).toEqual([]);
      expect(typeof message).toBe("string");

      const parsed = JSON.parse(message as string);
      expect(Object.keys(parsed)).toEqual(
        expect.arrayContaining([...DATADOG_COMPUTE_PATHS])
      );
      expect(parsed.metric).toBe(metric);
      expect(parsed.origin).toBe("api");
      expect(parsed.value).toBe(0.5);
    }
  );
});
