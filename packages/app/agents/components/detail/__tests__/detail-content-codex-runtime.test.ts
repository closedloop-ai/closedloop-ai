import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import { describe, expect, it } from "vitest";
import { extractCodexRuntimeMetadata } from "../codex-runtime-metadata";

type SessionMetadata = AgentSessionDetail["metadata"];

function codexMetadata(overrides: Record<string, unknown>): SessionMetadata {
  return { branch: "fea-3703", ...overrides } as SessionMetadata;
}

function tokenSnapshot(usage: unknown): unknown {
  return {
    timestamp: "2026-07-22T00:00:00.000Z",
    model: "gpt-5",
    lastTokenUsage: usage,
  };
}

describe("extractCodexRuntimeMetadata (FEA-3703)", () => {
  it("returns null for non-Codex sessions (no signal present)", () => {
    expect(extractCodexRuntimeMetadata(null)).toBeNull();
    expect(extractCodexRuntimeMetadata(codexMetadata({}))).toBeNull();
  });

  it("surfaces a fully populated snapshot (context window, latest usage, both rate-limit windows) with utilization", () => {
    const result = extractCodexRuntimeMetadata(
      codexMetadata({
        modelContextWindow: 200_000,
        codexLastTokenUsage: [
          tokenSnapshot({
            input: 40_000,
            output: 8000,
            cacheRead: 10_000,
            cacheWrite: 2000,
          }),
        ],
        codexRateLimits: {
          primary: {
            used_percent: 42.6,
            window_minutes: 300,
            resets_at: 1_780_960_632,
          },
          secondary: {
            used_percent: 5,
            window_minutes: 10_080,
            resets_at: 1_782_423_905,
          },
        },
      })
    );
    expect(result).not.toBeNull();
    expect(result?.modelContextWindow).toBe(200_000);
    expect(result?.latestTokenUsage).toEqual({
      input: 40_000,
      output: 8000,
      cacheRead: 10_000,
      cacheWrite: 2000,
      total: 60_000,
    });
    expect(result?.contextWindowUtilizationPercent).toBeCloseTo(30);
    expect(result?.rateLimits?.primary).toEqual({
      usedPercent: 42.6,
      windowMinutes: 300,
      resetsAtEpochSeconds: 1_780_960_632,
    });
    expect(result?.rateLimits?.secondary?.usedPercent).toBe(5);
  });

  it("preserves the PARTIAL case: only a context window, no usage, no rate limits", () => {
    const result = extractCodexRuntimeMetadata(
      codexMetadata({ modelContextWindow: 128_000 })
    );
    expect(result).toEqual({
      modelContextWindow: 128_000,
      latestTokenUsage: null,
      contextWindowUtilizationPercent: null,
      rateLimits: null,
    });
  });

  it("preserves the PARTIAL case: only rate limits (one window), no context window / usage", () => {
    const result = extractCodexRuntimeMetadata(
      codexMetadata({
        codexRateLimits: {
          primary: { used_percent: 90, window_minutes: null, resets_at: null },
          secondary: null,
        },
      })
    );
    expect(result?.modelContextWindow).toBeNull();
    expect(result?.latestTokenUsage).toBeNull();
    expect(result?.contextWindowUtilizationPercent).toBeNull();
    expect(result?.rateLimits?.primary).toEqual({
      usedPercent: 90,
      windowMinutes: null,
      resetsAtEpochSeconds: null,
    });
    expect(result?.rateLimits?.secondary).toBeNull();
  });

  it("returns null for the RESET snapshot: rate_limits present but every window null", () => {
    const result = extractCodexRuntimeMetadata(
      codexMetadata({ codexRateLimits: { primary: null, secondary: null } })
    );
    expect(result).toBeNull();
  });

  it("reads defensively against a MALFORMED synced blob (no throw, no bad values)", () => {
    expect(
      extractCodexRuntimeMetadata(
        codexMetadata({
          modelContextWindow: "200000",
          codexLastTokenUsage: "nope",
          codexRateLimits: 42,
        })
      )
    ).toBeNull();
    expect(
      extractCodexRuntimeMetadata(codexMetadata({ modelContextWindow: -5 }))
    ).toBeNull();
    const clamped = extractCodexRuntimeMetadata(
      codexMetadata({
        codexRateLimits: {
          primary: { used_percent: 150, window_minutes: -1, resets_at: "x" },
          secondary: null,
        },
      })
    );
    expect(clamped?.rateLimits?.primary).toEqual({
      usedPercent: 100,
      windowMinutes: null,
      resetsAtEpochSeconds: null,
    });
  });

  it("falls back to the last GOOD snapshot when the freshest entry is malformed/zero (staleness/last-good)", () => {
    const result = extractCodexRuntimeMetadata(
      codexMetadata({
        modelContextWindow: 100_000,
        codexLastTokenUsage: [
          tokenSnapshot({
            input: 1000,
            output: 500,
            cacheRead: 0,
            cacheWrite: 0,
          }),
          tokenSnapshot({
            input: 9000,
            output: 1000,
            cacheRead: 0,
            cacheWrite: 0,
          }),
          tokenSnapshot({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }),
          tokenSnapshot("garbage"),
        ],
      })
    );
    expect(result?.latestTokenUsage?.total).toBe(10_000);
    expect(result?.contextWindowUtilizationPercent).toBeCloseTo(10);
  });

  it("clamps utilization to 100% when a turn exceeds the reported window (never a >100% lie)", () => {
    const result = extractCodexRuntimeMetadata(
      codexMetadata({
        modelContextWindow: 1000,
        codexLastTokenUsage: [
          tokenSnapshot({
            input: 2000,
            output: 500,
            cacheRead: 0,
            cacheWrite: 0,
          }),
        ],
      })
    );
    expect(result?.contextWindowUtilizationPercent).toBe(100);
  });

  it("never surfaces raw reasoning content — only aggregate COUNTS are read from the snapshot", () => {
    const result = extractCodexRuntimeMetadata(
      codexMetadata({
        codexLastTokenUsage: [
          {
            timestamp: "2026-07-22T00:00:00.000Z",
            model: "gpt-5",
            reasoning:
              "SECRET private chain of thought that must never surface",
            text: "raw assistant message body",
            lastTokenUsage: {
              input: 5,
              output: 3,
              cacheRead: 0,
              cacheWrite: 0,
              reasoningText: "also secret",
            },
          },
        ],
      })
    );
    expect(result?.latestTokenUsage).toEqual({
      input: 5,
      output: 3,
      cacheRead: 0,
      cacheWrite: 0,
      total: 8,
    });
    expect(JSON.stringify(result)).not.toContain("SECRET");
    expect(JSON.stringify(result)).not.toContain("secret");
    expect(JSON.stringify(result)).not.toContain("raw assistant message");
  });
});
