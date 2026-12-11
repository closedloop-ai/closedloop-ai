import assert from "node:assert/strict";
import { describe, test, vi } from "vitest";
import { registerLogsActivityIpcHandlers } from "../src/main/ipc/logs-activity-ipc.js";
import type { LogEntry } from "../src/main/logging/gateway-logger.js";
import { LogsActivityIpcChannel } from "../src/shared/logs-activity-ipc-channel.js";
import {
  createIpcRegistrar,
  UNTRUSTED_EVENT,
} from "./helpers/ipc-registrar.js";

const SAMPLE_LOG_ENTRY: LogEntry = {
  timestamp: "2024-06-01T00:00:00.000Z",
  level: "info",
  tag: "gateway",
  message: "test log entry",
};

function makeRegistration(
  opts: { logEntries?: LogEntry[]; logFilePath?: string } = {}
) {
  const logEntries = opts.logEntries ?? [];

  const getLogEntries = vi.fn((): LogEntry[] => logEntries);
  const clearLogs = vi.fn((): void => undefined);
  const getLogFilePath = vi.fn(
    (): string => opts.logFilePath ?? "/var/log/app.log"
  );
  const openLogFile = vi.fn((): void => undefined);

  const harness = createIpcRegistrar();
  registerLogsActivityIpcHandlers(harness.registrar, {
    getLogEntries,
    clearLogs,
    getLogFilePath,
    openLogFile,
  });

  return {
    harness,
    getLogEntries,
    clearLogs,
    getLogFilePath,
    openLogFile,
  };
}

describe("logs-activity IPC registration", () => {
  test("registers exactly the channels declared in LogsActivityIpcChannel", () => {
    const { harness } = makeRegistration();
    assert.deepEqual(
      [...harness.channels()].sort(),
      Object.values(LogsActivityIpcChannel).sort()
    );
  });
});

describe("logs-activity IPC channels: ungated behaviour", () => {
  test("GetLogs returns the current log entries", () => {
    const { harness, getLogEntries } = makeRegistration({
      logEntries: [SAMPLE_LOG_ENTRY],
    });

    const result = harness.invoke(
      LogsActivityIpcChannel.GetLogs,
      UNTRUSTED_EVENT
    ) as LogEntry[];

    assert.equal(getLogEntries.mock.calls.length, 1);
    assert.deepEqual(result, [SAMPLE_LOG_ENTRY]);
  });

  test("ClearLogs delegates to clearLogs dep and returns nothing", () => {
    const { harness, clearLogs } = makeRegistration();

    const result = harness.invoke(
      LogsActivityIpcChannel.ClearLogs,
      UNTRUSTED_EVENT
    );

    assert.equal(clearLogs.mock.calls.length, 1);
    assert.equal(result, undefined);
  });

  test("GetLogFilePath returns the path from its dep", () => {
    const expectedPath = "/var/log/gateway-2024.log";
    const { harness, getLogFilePath } = makeRegistration({
      logFilePath: expectedPath,
    });

    const result = harness.invoke(
      LogsActivityIpcChannel.GetLogFilePath,
      UNTRUSTED_EVENT
    );

    assert.equal(getLogFilePath.mock.calls.length, 1);
    assert.equal(result, expectedPath);
  });

  test("OpenLogFile invokes openLogFile dep and returns nothing", () => {
    const { harness, openLogFile } = makeRegistration();

    const result = harness.invoke(
      LogsActivityIpcChannel.OpenLogFile,
      UNTRUSTED_EVENT
    );

    assert.equal(openLogFile.mock.calls.length, 1);
    assert.equal(result, undefined);
  });
});
