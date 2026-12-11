import {
  acquireInstanceLock,
  type HeldInstanceLock,
  InstanceLockHolderKind,
  InstanceLockOutcome,
  type InstanceLockRecord,
} from "./cross-process-instance-lock.js";
import { isIsolatedSecondInstanceLaunch } from "./loopback-port-isolation.js";

export type DesktopInstanceLockGateInput = {
  argv: readonly string[];
  isPackaged: boolean;
  log: {
    info: (message: string) => void;
    warn: (message: string) => void;
  };
  lockPath?: string;
};

export type DesktopInstanceLockGateResult =
  | {
      proceed: true;
      lock: HeldInstanceLock | null;
    }
  | { proceed: false; holder: InstanceLockRecord };

export function acquireDesktopInstanceLock(
  input: DesktopInstanceLockGateInput
): DesktopInstanceLockGateResult {
  if (isIsolatedSecondInstanceLaunch(input.argv, input)) {
    input.log.info(
      "isolated launch on ephemeral loopback ports; not taking the cross-process instance lock"
    );
    return { proceed: true, lock: null };
  }
  let acquisition: ReturnType<typeof acquireInstanceLock>;
  try {
    acquisition = acquireInstanceLock({
      kind: InstanceLockHolderKind.Desktop,
      releaseOnExit: false,
      ...(input.lockPath === undefined ? {} : { lockPath: input.lockPath }),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    input.log.warn(
      `cross-process instance lock unavailable; starting without it: ${message}`
    );
    return { proceed: true, lock: null };
  }
  if (acquisition.outcome === InstanceLockOutcome.Acquired) {
    return { proceed: true, lock: acquisition.lock };
  }
  const { holder, lockPath } = acquisition;
  const holderText = `${holder.kind} pid=${holder.pid} (${lockPath})`;
  if (holder.kind === InstanceLockHolderKind.Daemon) {
    input.log.info(
      `the ClosedLoop daemon holds the instance lock: ${holderText}; quitting this launch`
    );
    return { proceed: false, holder };
  }
  input.log.warn(
    `another Desktop profile holds the instance lock: ${holderText}; starting without it`
  );
  return { proceed: true, lock: null };
}
