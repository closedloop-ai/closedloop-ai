import { afterEach, describe, expect, it, vi } from "vitest";
import type { VendorBilledEntry } from "../src/main/cost/admin-billing.js";
import type { AdminKeyVendor } from "../src/main/cost/admin-key-store.js";
import {
  type AdminKeyStoreLike,
  CostReconciliationService,
  INITIAL_RECONCILIATION_DELAY_MS,
  RECONCILIATION_INTERVAL_MS,
} from "../src/main/cost/cost-reconciliation-service.js";
import type { ReconciliationRow } from "../src/main/cost/reconciliation-store.js";
import type { MeteredUsageRow } from "../src/main/cost/reconciliation-worker.js";

afterEach(() => {
  vi.useRealTimers();
});

function keyStore(
  vendor: AdminKeyVendor,
  keys: Array<string | null>
): AdminKeyStoreLike {
  let calls = 0;
  return {
    getKey: () => {
      const key = keys[Math.min(calls, keys.length - 1)] ?? null;
      calls += 1;
      return key;
    },
    getStatus: () => ({ vendor, hasKey: keys[0] !== null }),
    setKey: () => {},
    clearKey: () => {},
  };
}

function memoryStore(): {
  upsert: (rows: readonly ReconciliationRow[]) => number;
  list: () => ReconciliationRow[];
} {
  const rows: ReconciliationRow[] = [];
  return {
    upsert: (incoming) => {
      rows.push(...incoming);
      return incoming.length;
    },
    list: () => rows,
  };
}

const USAGE: MeteredUsageRow[] = [
  {
    sessionId: "a1",
    model: "claude-opus-4-5",
    startedAt: "2026-05-20T10:00:00Z",
    billingMode: "api",
    inputTokens: 10_000,
    outputTokens: 2000,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  },
];

const BILLED: VendorBilledEntry[] = [
  {
    day: "2026-05-20",
    model: "claude-opus-4-5",
    amountMicroCents: 500_000_000,
    label: null,
  },
];

function throwingAnthropic(thrown: unknown): CostReconciliationService {
  return new CostReconciliationService({
    anthropicKeyStore: keyStore("anthropic", ["sk-ant"]),
    openaiKeyStore: keyStore("openai", [null]),
    store: memoryStore(),
    loadUsageRows: () => USAGE,
    createAnthropicClient: () => ({
      fetchCostReport: () => Promise.reject(thrown),
    }),
    now: () => new Date("2026-05-28T00:00:00Z"),
  });
}

describe("CostReconciliationService error messages", () => {
  it("reports a thrown string verbatim", async () => {
    const summary =
      await throwingAnthropic("rate limited").runReconciliationNow();

    expect(summary.errors).toEqual([
      { vendor: "anthropic", message: "rate limited" },
    ]);
    expect(summary.vendorsReconciled).toEqual([]);
  });

  it("reports a non-Error, non-string throw as unknown error", async () => {
    const summary = await throwingAnthropic({ code: 7 }).runReconciliationNow();

    expect(summary.errors).toEqual([
      { vendor: "anthropic", message: "unknown error" },
    ]);
  });
});

describe("CostReconciliationService key cleared mid-run", () => {
  it("reconciles nothing and builds no client when the key vanishes after the has-key check", async () => {
    const createAnthropicClient = vi.fn();
    const service = new CostReconciliationService({
      anthropicKeyStore: keyStore("anthropic", ["sk-ant", null]),
      openaiKeyStore: keyStore("openai", [null]),
      store: memoryStore(),
      loadUsageRows: () => USAGE,
      createAnthropicClient,
      now: () => new Date("2026-05-28T00:00:00Z"),
    });

    const summary = await service.runReconciliationNow();

    expect(createAnthropicClient).not.toHaveBeenCalled();
    expect(summary.vendorsReconciled).toEqual(["anthropic"]);
    expect(summary.vendorsQueried).toEqual([]);
    expect(summary.rowsWritten).toBe(0);
  });
});

describe("CostReconciliationService defaults", () => {
  it("stamps computedAt from the real clock when none is injected", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-01T12:34:56.000Z"));
    const service = new CostReconciliationService({
      anthropicKeyStore: keyStore("anthropic", ["sk-ant"]),
      openaiKeyStore: keyStore("openai", [null]),
      store: memoryStore(),
      loadUsageRows: () => [],
      createAnthropicClient: () => ({ fetchCostReport: async () => [] }),
    });

    const summary = await service.runReconciliationNow();

    expect(summary.computedAt).toBe("2026-06-01T12:34:56.000Z");
  });

  it("schedules and clears both timers through the default timer functions", () => {
    vi.useFakeTimers();
    const service = new CostReconciliationService({
      anthropicKeyStore: keyStore("anthropic", [null]),
      openaiKeyStore: keyStore("openai", [null]),
      store: memoryStore(),
      loadUsageRows: () => [],
    });

    service.start();
    expect(vi.getTimerCount()).toBe(2);

    service.stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("stop before start clears nothing", () => {
    const clearInterval = vi.fn();
    const clearTimeout = vi.fn();
    const service = new CostReconciliationService({
      anthropicKeyStore: keyStore("anthropic", [null]),
      openaiKeyStore: keyStore("openai", [null]),
      store: memoryStore(),
      loadUsageRows: () => [],
      clearInterval,
      clearTimeout,
    });

    service.stop();

    expect(clearInterval).not.toHaveBeenCalled();
    expect(clearTimeout).not.toHaveBeenCalled();
  });
});

describe("CostReconciliationService scheduled pass logging", () => {
  it("logs the drift notice count when a scheduled pass finds drift", async () => {
    const handlers = new Map<number, () => void>();
    const logs: string[] = [];
    const service = new CostReconciliationService({
      anthropicKeyStore: keyStore("anthropic", ["sk-ant"]),
      openaiKeyStore: keyStore("openai", [null]),
      store: memoryStore(),
      loadUsageRows: () => USAGE,
      createAnthropicClient: () => ({ fetchCostReport: async () => BILLED }),
      now: () => new Date("2026-05-28T00:00:00Z"),
      log: (message) => logs.push(message),
      setTimeout: (handler, ms) => {
        handlers.set(ms, handler);
        return setTimeout(() => {}, 0);
      },
      setInterval: (handler, ms) => {
        handlers.set(ms, handler);
        return setInterval(() => {}, 1_000_000);
      },
    });

    service.start();
    service.stop();
    handlers.get(RECONCILIATION_INTERVAL_MS)?.();

    await vi.waitFor(() => {
      expect(logs).toHaveLength(1);
    });
    expect(logs).toEqual([
      "cost reconciliation: 1 drift notice(s) over threshold",
    ]);
    expect(handlers.has(INITIAL_RECONCILIATION_DELAY_MS)).toBe(true);
  });
});
