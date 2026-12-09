import {
  describeInstanceLockHolder,
  InstanceLockHolderKind,
  type InstanceLockRecord,
} from "../../main/lifecycle/cross-process-instance-lock.js";
import {
  cliDaemonRefusedSession,
  cliDaemonStartTimeout,
  cliDaemonStopTimeout,
  cliNoServiceManager,
} from "../daemon-cli-copy.js";
import {
  DaemonNotRunningError,
  sendDaemonControlRequest,
} from "../daemon-control-client.js";
import {
  DaemonControlCommand,
  type DaemonControlReply,
  type DaemonControlRequest,
} from "../daemon-control-protocol.js";
import type { ServiceManager } from "./service-manager.js";

const DAEMON_START_TIMEOUT_MS = 30_000;
const DAEMON_STOP_TIMEOUT_MS = 15_000;
const DAEMON_POLL_INTERVAL_MS = 250;

export class DaemonStillRunningError extends Error {
  constructor() {
    super(cliDaemonStopTimeout(DAEMON_STOP_TIMEOUT_MS / 1000));
    this.name = "DaemonStillRunningError";
  }
}

export type ServiceControl = {
  ensureRunning(): Promise<void>;
  stop(): Promise<void>;
  request(request: DaemonControlRequest): Promise<DaemonControlReply | null>;
};

export type ServiceControlDeps = {
  dataDir: string;
  service: ServiceManager | null;
  platform: NodeJS.Platform;
  readLockHolder: () => InstanceLockRecord | null;
  send?: typeof sendDaemonControlRequest;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
};

export function createServiceControl(deps: ServiceControlDeps): ServiceControl {
  const send = deps.send ?? sendDaemonControlRequest;
  const sleep =
    deps.sleep ??
    ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  const now = deps.now ?? Date.now;

  const request: ServiceControl["request"] = async (message) => {
    try {
      return await send(deps.dataDir, message);
    } catch (error) {
      if (error instanceof DaemonNotRunningError) {
        return null;
      }
      throw error;
    }
  };

  const waitFor = async (
    timeoutMs: number,
    settled: (reply: DaemonControlReply | null) => boolean,
    probe: () => Promise<DaemonControlReply | null> = () =>
      request({ command: DaemonControlCommand.Status })
  ): Promise<boolean> => {
    const deadline = now() + timeoutMs;
    while (now() < deadline) {
      if (settled(await probe())) {
        return true;
      }
      await sleep(DAEMON_POLL_INTERVAL_MS);
    }
    return false;
  };

  const reloadSession = async (): Promise<boolean> => {
    const reload = await request({
      command: DaemonControlCommand.ReloadSession,
    });
    if (reload === null) {
      return false;
    }
    if (!reload.ok) {
      throw new Error(cliDaemonRefusedSession(reload.error));
    }
    return true;
  };

  return {
    request,
    ensureRunning: async () => {
      if (await reloadSession()) {
        return;
      }
      const holder = deps.readLockHolder();
      if (holder?.kind === InstanceLockHolderKind.Desktop) {
        throw new Error(describeInstanceLockHolder(holder));
      }
      if (deps.service === null) {
        throw new Error(cliNoServiceManager(deps.platform));
      }
      await deps.service.ensureRunning();
      if (
        !(await waitFor(DAEMON_START_TIMEOUT_MS, (reply) => reply !== null))
      ) {
        const after = deps.readLockHolder();
        throw new Error(
          after === null
            ? cliDaemonStartTimeout(DAEMON_START_TIMEOUT_MS / 1000)
            : describeInstanceLockHolder(after)
        );
      }
      await reloadSession();
    },
    stop: async () => {
      let failure: unknown = null;
      try {
        await deps.service?.stop();
      } catch (error) {
        failure = error;
      }
      await request({ command: DaemonControlCommand.Shutdown }).catch(
        () => null
      );
      const stopped = (reply: DaemonControlReply | null) =>
        reply === null &&
        deps.readLockHolder()?.kind !== InstanceLockHolderKind.Daemon;
      const probe = () =>
        request({ command: DaemonControlCommand.Status }).catch(() => null);
      if (!(await waitFor(DAEMON_STOP_TIMEOUT_MS, stopped, probe))) {
        throw new DaemonStillRunningError();
      }
      if (failure !== null) {
        throw failure;
      }
    },
  };
}
