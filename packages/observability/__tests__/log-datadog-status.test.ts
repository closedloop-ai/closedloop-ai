import { afterEach, describe, expect, it, vi } from "vitest";
import type { DatadogLogEntry } from "../log";
import { LogLevel } from "../log-emit-rule";
import {
  deleteEnvForTest,
  importLogWithFetch,
  importModuleWithFetch,
  parseFlushedBody,
} from "./test-helpers";

const LEVELS = Object.values(LogLevel);

type Emitted = DatadogLogEntry & { callerStatus?: unknown };

function entryFor(entries: readonly Emitted[], message: string): Emitted {
  const match = entries.find((entry) => entry.message === message);
  if (!match) {
    throw new Error(
      `no flushed entry with message "${message}" — got ${entries.map((entry) => entry.message).join(", ")}`
    );
  }
  return match;
}

async function emitToIntake(
  level: LogLevel,
  message: string,
  meta?: Record<string, unknown>
): Promise<Emitted> {
  vi.stubEnv("DD_API_KEY", "test-key");
  vi.spyOn(console, level).mockImplementation(() => {});

  const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
  const log = await importLogWithFetch(fetchMock);

  log[level](message, ...(meta ? [meta] : []));
  await log.flush();

  return entryFor(parseFlushedBody<Emitted>(fetchMock), message);
}

async function emitToConsole(
  level: LogLevel,
  message: string,
  meta?: Record<string, unknown>
): Promise<Emitted> {
  vi.stubEnv("DD_LOGS_JSON", "1");
  deleteEnvForTest("DD_API_KEY");
  const spy = vi.spyOn(console, level).mockImplementation(() => {});

  const fetchMock = vi.fn();
  const { log } = await importModuleWithFetch(
    fetchMock,
    () => import("../log")
  );
  spy.mockClear();

  log[level](message, ...(meta ? [meta] : []));

  if (spy.mock.calls.length !== 1) {
    throw new Error(
      `expected exactly one console.${level} call, got ${spy.mock.calls.length}`
    );
  }
  const [line, ...rest] = spy.mock.calls[0];
  if (typeof line !== "string" || rest.length > 0) {
    throw new Error(
      `expected one JSON string arg, got ${spy.mock.calls[0].length} arg(s) starting with ${typeof line}`
    );
  }
  return JSON.parse(line) as Emitted;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe.each([
  ["agentless intake payload", emitToIntake],
  ["structured console line", emitToConsole],
])("%s carries status alongside level", (_sink, emit) => {
  it.each(LEVELS)(
    "log.%s emits status and level as the same severity",
    async (level) => {
      const entry = await emit(level, "severity probe");

      expect(entry.level).toBe(level);
      expect(entry.status).toBe(level);
    }
  );

  it("keeps the emitted severity authoritative over a caller's meta status", async () => {
    const entry = await emit(LogLevel.Error, "Unable to fetch user", {
      status: 404,
    });

    expect(entry.status).toBe(LogLevel.Error);
    expect(entry.level).toBe(LogLevel.Error);
  });

  it("relocates the caller's status to callerStatus instead of dropping it", async () => {
    const entry = await emit(
      LogLevel.Warn,
      "Loop has unrecognized status value",
      {
        status: "owner_failure",
        loopId: "loop_1",
      }
    );

    expect(entry.callerStatus).toBe("owner_failure");
    expect(entry.status).toBe(LogLevel.Warn);
    expect(entry.loopId).toBe("loop_1");
  });

  it("leaves callerStatus off an entry whose meta had no status", async () => {
    const entry = await emit(LogLevel.Error, "Relay request failed", {
      computeTargetId: "ct_1",
    });

    expect(entry).not.toHaveProperty("callerStatus");
    expect(entry.computeTargetId).toBe("ct_1");
  });
});
