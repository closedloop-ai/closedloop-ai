import { afterEach, describe, expect, it, vi } from "vitest";
import { log } from "../log";
import { SHORT_HASH_PATTERN } from "../redact-correlation";
import { ConnectionState, emitProtocolMetric } from "../telemetry/metrics";
import { Origin } from "../telemetry/origin";

const RAW_GATEWAY_SESSION_ID = "a1b2c3d4-e5f6-7890-abcd-ef1234567890";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("emitProtocolMetric — gatewaySessionId redaction", () => {
  it("hashes gatewaySessionId and never logs the raw token (heartbeat_freshness)", () => {
    const spy = vi.spyOn(log, "info").mockImplementation(() => {});

    emitProtocolMetric({
      metric: "heartbeat_freshness",
      origin: Origin.Api,
      value: 12,
      computeTargetId: "ct-1",
      gatewaySessionId: RAW_GATEWAY_SESSION_ID,
      timestamp: "2026-06-29T00:00:00.000Z",
    });

    const logged = spy.mock.calls.at(-1)?.[0] as string;
    const parsed = JSON.parse(logged) as Record<string, unknown>;
    expect(parsed._telemetryMetric).toBe(true);
    expect(parsed.gatewaySessionId).toEqual(
      expect.stringMatching(SHORT_HASH_PATTERN)
    );
    expect(parsed.gatewaySessionId).not.toBe(RAW_GATEWAY_SESSION_ID);
    expect(logged).not.toContain(RAW_GATEWAY_SESSION_ID);
  });

  it("redacts the connection_state_count gatewaySessionId too", () => {
    const spy = vi.spyOn(log, "info").mockImplementation(() => {});

    emitProtocolMetric({
      metric: "connection_state_count",
      state: ConnectionState.Online,
      count: 1,
      computeTargetId: "ct-1",
      gatewaySessionId: RAW_GATEWAY_SESSION_ID,
      timestamp: "2026-06-29T00:00:00.000Z",
    });

    const logged = spy.mock.calls.at(-1)?.[0] as string;
    expect(logged).not.toContain(RAW_GATEWAY_SESSION_ID);
    expect(
      (JSON.parse(logged) as Record<string, unknown>).gatewaySessionId
    ).toEqual(expect.stringMatching(SHORT_HASH_PATTERN));
  });
});
