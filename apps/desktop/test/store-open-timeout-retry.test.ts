import { AppBootFailureKind } from "@closedloop-ai/telemetry-contract/app-boot-failure-kind";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { bootstrapAgentDashboardRuntime } from "../src/main/dashboard/agent-dashboard-runtime-bootstrap.js";
import { STORE_OPEN_DEADLINE_MS } from "../src/main/database/db-host/db-store-deadlines.js";
import {
  DesktopMigrationError,
  MigrationRefusalKind,
} from "../src/main/lifecycle/migration-refusal.js";
import { READY_AGENT_MONITOR_RUNTIME_STATUS } from "../src/shared/agent-monitor-status.js";
import {
  bootstrapDeps,
  storeOpenTimeoutError,
} from "./agent-dashboard-bootstrap-fixture.js";

const createRuntime = vi.fn();

vi.mock(
  "../src/main/dashboard/agent-dashboard-design-system-runtime.js",
  () => ({
    createAgentDashboardDesignSystemRuntime: createRuntime,
  })
);

vi.mock("electron", () => ({
  app: { getPath: () => "/tmp/store-open-timeout-retry" },
  Notification: class {
    show() {
      return undefined;
    }
  },
}));

const OPENED_RUNTIME = { opened: true };

function migrationRefusal(): Error {
  return new DesktopMigrationError(
    MigrationRefusalKind.ChecksumDrift,
    "checksum drift on 0099_from_the_future"
  );
}

function recordingSleep(): {
  waits: number[];
  sleep: (ms: number) => Promise<void>;
} {
  const waits: number[] = [];
  return {
    waits,
    sleep: (ms: number) => {
      waits.push(ms);
      return Promise.resolve();
    },
  };
}

beforeEach(() => {
  createRuntime.mockReset();
});

describe("ISS-9197 — a store-open timeout is retried", () => {
  test("recovers when a later attempt opens, and never reports a failure", async () => {
    const { waits, sleep } = recordingSleep();
    const setAgentMonitorFailed = vi.fn();
    const emitAppExceptionEvent = vi.fn();
    const registerDisabledAgentDashboardDbIpcHandlers = vi.fn();
    const statuses: unknown[] = [];
    createRuntime
      .mockRejectedValueOnce(storeOpenTimeoutError())
      .mockRejectedValueOnce(storeOpenTimeoutError())
      .mockResolvedValueOnce(OPENED_RUNTIME);

    const result = await bootstrapAgentDashboardRuntime(
      bootstrapDeps({
        sleepBeforeStoreOpenRetry: sleep,
        setAgentMonitorFailed,
        emitAppExceptionEvent,
        registerDisabledAgentDashboardDbIpcHandlers,
        setAgentMonitorRuntimeStatus: (status) => statuses.push(status),
      })
    );

    expect(result).toEqual({ ok: true, runtime: OPENED_RUNTIME });
    expect(createRuntime).toHaveBeenCalledTimes(3);
    expect(waits).toHaveLength(2);
    expect(setAgentMonitorFailed).not.toHaveBeenCalled();
    expect(registerDisabledAgentDashboardDbIpcHandlers).not.toHaveBeenCalled();
    expect(statuses).toEqual([READY_AGENT_MONITOR_RUNTIME_STATUS]);
    expect(emitAppExceptionEvent).toHaveBeenCalledTimes(1);
    expect(emitAppExceptionEvent.mock.calls[0]?.[0]).toMatchObject({
      error: { message: expect.stringContaining("recovered") },
    });
  });

  test("backs OFF rather than retrying flat out", async () => {
    const { waits, sleep } = recordingSleep();
    createRuntime.mockRejectedValue(storeOpenTimeoutError());

    await bootstrapAgentDashboardRuntime(
      bootstrapDeps({ sleepBeforeStoreOpenRetry: sleep })
    );

    expect(waits.length).toBeGreaterThan(1);
    for (const [index, wait] of waits.entries()) {
      expect(wait).toBeGreaterThan(index === 0 ? 0 : (waits[index - 1] ?? 0));
    }
  });

  test("is BOUNDED — a timeout that never clears still terminates", async () => {
    const { waits, sleep } = recordingSleep();
    const setAgentMonitorFailed = vi.fn();
    createRuntime.mockRejectedValue(storeOpenTimeoutError());

    const result = await bootstrapAgentDashboardRuntime(
      bootstrapDeps({ sleepBeforeStoreOpenRetry: sleep, setAgentMonitorFailed })
    );

    expect(result).toEqual({ ok: false });
    expect(createRuntime).toHaveBeenCalledTimes(waits.length + 1);
    expect(setAgentMonitorFailed).toHaveBeenCalledTimes(1);
  });

  test("pins the ladder itself against independently written literals", async () => {
    const { waits, sleep } = recordingSleep();
    createRuntime.mockRejectedValue(storeOpenTimeoutError());

    await bootstrapAgentDashboardRuntime(
      bootstrapDeps({ sleepBeforeStoreOpenRetry: sleep })
    );

    expect(waits).toEqual([30_000, 120_000]);
    expect(createRuntime).toHaveBeenCalledTimes(3);
    const backoffMs = waits.reduce((total, wait) => total + wait, 0);
    expect(backoffMs + 3 * STORE_OPEN_DEADLINE_MS).toBe(1_950_000);
  });
});

describe("ISS-9197 — a deterministic open failure still terminates at once", () => {
  test.each([
    ["a migration refusal", migrationRefusal],
    [
      "a packaging break",
      () =>
        Object.assign(new Error("Cannot find module 'electron'"), {
          code: "ERR_MODULE_NOT_FOUND",
        }),
    ],
    ["an unclassified failure", () => new Error("SQLITE_BUSY")],
  ])("does not retry %s", async (_label, makeError) => {
    const { waits, sleep } = recordingSleep();
    const setAgentMonitorFailed = vi.fn();
    createRuntime.mockRejectedValue(makeError());

    const result = await bootstrapAgentDashboardRuntime(
      bootstrapDeps({ sleepBeforeStoreOpenRetry: sleep, setAgentMonitorFailed })
    );

    expect(result).toEqual({ ok: false });
    expect(createRuntime).toHaveBeenCalledTimes(1);
    expect(waits).toEqual([]);
    expect(setAgentMonitorFailed).toHaveBeenCalledTimes(1);
  });

  test("a refusal reached AFTER a timeout stops the ladder there", async () => {
    const { waits, sleep } = recordingSleep();
    createRuntime
      .mockRejectedValueOnce(storeOpenTimeoutError())
      .mockRejectedValueOnce(migrationRefusal());

    const result = await bootstrapAgentDashboardRuntime(
      bootstrapDeps({ sleepBeforeStoreOpenRetry: sleep })
    );

    expect(result).toEqual({ ok: false });
    expect(createRuntime).toHaveBeenCalledTimes(2);
    expect(waits).toHaveLength(1);
  });
});

describe("ISS-9197 — the ladder abandons itself when the app quits", () => {
  test("stops forking once teardown begins mid-backoff", async () => {
    let shuttingDown = false;
    const setAgentMonitorFailed = vi.fn();
    const emitAppExceptionEvent = vi.fn();
    const refreshTrayState = vi.fn();
    createRuntime.mockRejectedValue(storeOpenTimeoutError());

    const result = await bootstrapAgentDashboardRuntime(
      bootstrapDeps({
        setAgentMonitorFailed,
        emitAppExceptionEvent,
        refreshTrayState,
        isShuttingDown: () => shuttingDown,
        sleepBeforeStoreOpenRetry: () => {
          shuttingDown = true;
          return Promise.resolve();
        },
      })
    );

    expect(result).toEqual({ ok: false });
    expect(createRuntime).toHaveBeenCalledTimes(1);
    expect(setAgentMonitorFailed).not.toHaveBeenCalled();
    expect(emitAppExceptionEvent).not.toHaveBeenCalled();
    expect(refreshTrayState).not.toHaveBeenCalled();
  });

  test("does not even open when teardown already began", async () => {
    const refreshTrayState = vi.fn();
    createRuntime.mockRejectedValue(storeOpenTimeoutError());

    const result = await bootstrapAgentDashboardRuntime(
      bootstrapDeps({
        isShuttingDown: () => true,
        refreshTrayState,
        sleepBeforeStoreOpenRetry: () => Promise.resolve(),
      })
    );

    expect(result).toEqual({ ok: false });
    expect(createRuntime).not.toHaveBeenCalled();
    expect(refreshTrayState).not.toHaveBeenCalled();
  });

  test("closes a runtime that finished opening into a quitting process", async () => {
    let shuttingDown = false;
    const beginClosing = vi.fn();
    const close = vi.fn(() => Promise.resolve());
    const statuses: unknown[] = [];
    createRuntime.mockImplementation(async () => {
      await Promise.resolve();
      shuttingDown = true;
      return { beginClosing, close };
    });

    const result = await bootstrapAgentDashboardRuntime(
      bootstrapDeps({
        isShuttingDown: () => shuttingDown,
        setAgentMonitorRuntimeStatus: (status) => statuses.push(status),
      })
    );

    expect(result).toEqual({ ok: false });
    expect(beginClosing).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    expect(statuses).toEqual([]);
  });

  test("a failing close on that path does not become another attempt", async () => {
    let shuttingDown = false;
    createRuntime.mockImplementation(async () => {
      await Promise.resolve();
      shuttingDown = true;
      return {
        beginClosing: () => undefined,
        close: () => Promise.reject(storeOpenTimeoutError()),
      };
    });

    const result = await bootstrapAgentDashboardRuntime(
      bootstrapDeps({
        isShuttingDown: () => shuttingDown,
        sleepBeforeStoreOpenRetry: () => Promise.resolve(),
      })
    );

    expect(result).toEqual({ ok: false });
    expect(createRuntime).toHaveBeenCalledTimes(1);
  });

  test("a quit during the ladder does not suppress an ordinary failure report", async () => {
    const setAgentMonitorFailed = vi.fn();
    const refreshTrayState = vi.fn();
    createRuntime.mockRejectedValue(storeOpenTimeoutError());

    await bootstrapAgentDashboardRuntime(
      bootstrapDeps({
        setAgentMonitorFailed,
        refreshTrayState,
        isShuttingDown: () => false,
        sleepBeforeStoreOpenRetry: () => Promise.resolve(),
      })
    );

    expect(setAgentMonitorFailed).toHaveBeenCalledTimes(1);
    expect(refreshTrayState).toHaveBeenCalledTimes(1);
  });
});

describe("ISS-9197 — an install that stays dark is visible to the fleet", () => {
  test("reports the exhausted timeout as its own boot-failure kind, once", async () => {
    const { sleep } = recordingSleep();
    const emitAppExceptionEvent = vi.fn();
    createRuntime.mockRejectedValue(storeOpenTimeoutError());

    await bootstrapAgentDashboardRuntime(
      bootstrapDeps({ sleepBeforeStoreOpenRetry: sleep, emitAppExceptionEvent })
    );

    expect(emitAppExceptionEvent).toHaveBeenCalledTimes(1);
    expect(emitAppExceptionEvent.mock.calls[0]?.[0]).toMatchObject({
      bootFailureKind: AppBootFailureKind.StoreOpenTimeout,
    });
  });

  test("and the message says so too, for installs older than the kind", async () => {
    const { sleep } = recordingSleep();
    const emitAppExceptionEvent = vi.fn();
    createRuntime.mockRejectedValue(storeOpenTimeoutError());

    await bootstrapAgentDashboardRuntime(
      bootstrapDeps({ sleepBeforeStoreOpenRetry: sleep, emitAppExceptionEvent })
    );

    const emitted = emitAppExceptionEvent.mock.calls[0]?.[0] as {
      error: Error;
    };
    expect(emitted.error.message).toBe(
      "Agent Monitor runtime failed to initialize: store open exceeded its deadline"
    );
    expect(emitted.error.stack).toBeUndefined();
    expect(emitted.error.message).not.toContain("600000");
  });
});

describe("ISS-9197 — an install that RECOVERS is visible to the fleet too", () => {
  test("reports the CLEARED timeout on the same event and kind, once", async () => {
    const { sleep } = recordingSleep();
    const emitAppExceptionEvent = vi.fn();
    createRuntime
      .mockRejectedValueOnce(storeOpenTimeoutError())
      .mockResolvedValueOnce(OPENED_RUNTIME);

    const result = await bootstrapAgentDashboardRuntime(
      bootstrapDeps({ sleepBeforeStoreOpenRetry: sleep, emitAppExceptionEvent })
    );

    expect(result).toEqual({ ok: true, runtime: OPENED_RUNTIME });
    expect(emitAppExceptionEvent).toHaveBeenCalledTimes(1);
    const emitted = emitAppExceptionEvent.mock.calls[0]?.[0] as {
      error: Error;
      bootFailureKind: string;
    };
    expect(emitted.bootFailureKind).toBe(AppBootFailureKind.StoreOpenTimeout);
    expect(emitted.error.message).toBe(
      "Agent Monitor runtime recovered from a store open deadline on attempt 2 of 3"
    );
    expect(emitted.error.stack).toBeUndefined();
  });

  test("and says nothing at all when the first attempt opens", async () => {
    const emitAppExceptionEvent = vi.fn();
    createRuntime.mockResolvedValueOnce(OPENED_RUNTIME);

    const result = await bootstrapAgentDashboardRuntime(
      bootstrapDeps({ emitAppExceptionEvent })
    );

    expect(result).toEqual({ ok: true, runtime: OPENED_RUNTIME });
    expect(emitAppExceptionEvent).not.toHaveBeenCalled();
  });
});
