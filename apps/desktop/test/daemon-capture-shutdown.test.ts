import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STORE_OPEN_TIMEOUT_SIGNATURE } from "../src/shared/transient-db-host-error.js";

const createAgentCaptureCoreMock = vi.hoisted(() => vi.fn());

vi.mock("../src/main/dashboard/agent-capture-core.js", () => ({
  createAgentCaptureCore: createAgentCaptureCoreMock,
}));
vi.mock("../src/main/dashboard/agent-capture-host-options.js", () => ({
  buildAgentCaptureHostOptions: () => ({}),
}));
vi.mock("../src/main/session/wire-org-directory-persistence.js", () => ({
  wireOrgDirectoryPersistence: () => Promise.resolve(),
}));

import {
  createDaemonCaptureSlot,
  openDaemonCaptureCore,
  waitForCaptureOpen,
} from "../src/daemon/daemon-capture.js";

type OpenInput = Parameters<typeof openDaemonCaptureCore>[0];

function openInput(signal: AbortSignal, isShuttingDown: () => boolean) {
  const emitAppExceptionEvent = vi.fn();
  const input = {
    options: {
      dataDir: "daemon-data",
      session: { manager: {}, credentials: {} },
      cloud: { sessionSyncIdentity: {} },
      slot: createDaemonCaptureSlot(),
      appOtelRuntime: { emitAppExceptionEvent },
    },
    orgDirectoryCwd: "daemon-data",
    isPackaged: false,
    isShuttingDown,
    shutdownSignal: signal,
    forkUtilityProcess: vi.fn(),
  } as unknown as OpenInput;
  return { input, emitAppExceptionEvent };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  createAgentCaptureCoreMock.mockReset();
});

describe("daemon shutdown during a store open (ISS-13458)", () => {
  it("shutdown cuts the retry backoff short instead of waiting it out", async () => {
    const shutdown = new AbortController();
    let shuttingDown = false;
    createAgentCaptureCoreMock.mockImplementation(() =>
      Promise.reject(new Error(`${STORE_OPEN_TIMEOUT_SIGNATURE} 600s`))
    );
    const { input, emitAppExceptionEvent } = openInput(
      shutdown.signal,
      () => shuttingDown
    );
    let settled = false;

    const opening = openDaemonCaptureCore(input).then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toBe(false);
    expect(vi.getTimerCount()).toBe(1);

    shuttingDown = true;
    shutdown.abort();
    await vi.advanceTimersByTimeAsync(0);

    expect(settled).toBe(true);
    expect(createAgentCaptureCoreMock).toHaveBeenCalledTimes(1);
    expect(emitAppExceptionEvent).not.toHaveBeenCalled();
    await opening;
  });

  it("shutdown stops waiting for an open that has not settled", async () => {
    let settled = false;
    const waiting = waitForCaptureOpen(
      new Promise<void>(() => undefined),
      5000
    ).then(() => {
      settled = true;
    });

    await vi.advanceTimersByTimeAsync(4999);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toBe(true);
    await waiting;
  });
});
