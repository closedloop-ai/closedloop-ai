import { describe, expect, it, vi } from "vitest";
import { DaemonNotRunningError } from "../src/daemon/daemon-control-client.js";
import {
  DaemonControlCommand,
  type DaemonControlReply,
  type DaemonControlRequest,
  type DaemonStatus,
} from "../src/daemon/daemon-control-protocol.js";
import {
  createServiceControl,
  DaemonStillRunningError,
} from "../src/daemon/service/service-control.js";
import {
  type ServiceManager,
  ServiceManagerKind,
} from "../src/daemon/service/service-manager.js";
import {
  InstanceLockHolderKind,
  type InstanceLockRecord,
} from "../src/main/lifecycle/cross-process-instance-lock.js";

const OK: DaemonControlReply = { ok: true, status: {} as DaemonStatus };

describe("service control sign-in", () => {
  it("reloads a daemon it had to start", async () => {
    let running = false;
    const sent: DaemonControlRequest["command"][] = [];
    const service: ServiceManager = {
      kind: ServiceManagerKind.Launchd,
      ensureRunning: vi.fn(() => {
        running = true;
        return Promise.resolve();
      }),
      stop: vi.fn(),
      read: vi.fn(),
    };
    const control = createServiceControl({
      dataDir: "daemon-data",
      service,
      platform: "darwin",
      readLockHolder: () => null,
      send: (_dataDir, request) => {
        if (!running) {
          return Promise.reject(new DaemonNotRunningError());
        }
        sent.push(request.command);
        return Promise.resolve(OK);
      },
      sleep: () => Promise.resolve(),
    });

    await control.ensureRunning();

    expect(service.ensureRunning).toHaveBeenCalledTimes(1);
    expect(sent.at(-1)).toBe(DaemonControlCommand.ReloadSession);
  });
});

const DAEMON_HOLDER: InstanceLockRecord = {
  pid: 4242,
  kind: InstanceLockHolderKind.Daemon,
  startedAt: "2026-11-09T00:00:00.000Z",
  version: "0.0.0",
};

function stoppingControl(
  lockPollsUntilReleased: number,
  send: () => Promise<DaemonControlReply> = () =>
    Promise.reject(new DaemonNotRunningError())
) {
  let now = 0;
  let lockPolls = 0;
  const service: ServiceManager = {
    kind: ServiceManagerKind.Launchd,
    ensureRunning: vi.fn(),
    stop: vi.fn(() => Promise.resolve()),
    read: vi.fn(),
  };
  const control = createServiceControl({
    dataDir: "daemon-data",
    service,
    platform: "darwin",
    readLockHolder: () => {
      lockPolls += 1;
      return lockPolls > lockPollsUntilReleased ? null : DAEMON_HOLDER;
    },
    send,
    sleep: (ms) => {
      now += ms;
      return Promise.resolve();
    },
    now: () => now,
  });
  return { control, lockPolls: () => lockPolls };
}

describe("service control stop", () => {
  it("waits for the daemon to release the instance lock, not only its socket", async () => {
    const { control, lockPolls } = stoppingControl(3);

    await control.stop();

    expect(lockPolls()).toBe(4);
  });

  it("a daemon that keeps the lock past the stop wait is still running", async () => {
    const { control } = stoppingControl(Number.POSITIVE_INFINITY);

    await expect(control.stop()).rejects.toBeInstanceOf(
      DaemonStillRunningError
    );
  });

  it("a shutdown request that times out leaves a daemon holding the lock still running", async () => {
    const { control } = stoppingControl(Number.POSITIVE_INFINITY, () =>
      Promise.reject(new Error("daemon control request timed out"))
    );

    await expect(control.stop()).rejects.toBeInstanceOf(
      DaemonStillRunningError
    );
  });

  it("a socket reset while the daemon exits still waits for the lock", async () => {
    const reset = Object.assign(new Error("socket hang up"), {
      code: "ECONNRESET",
    });
    const { control, lockPolls } = stoppingControl(3, () =>
      Promise.reject(reset)
    );

    await control.stop();

    expect(lockPolls()).toBe(4);
  });
});
