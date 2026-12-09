import {
  describeInstanceLockHolder,
  type InstanceLockRecord,
} from "./cross-process-instance-lock.js";
import { isWindowRevealSuppressed } from "./window-reveal-suppression.js";

export type InstanceLockHeldNoticeDeps = {
  argv: readonly string[];
  isPackaged: boolean;
  whenReady: () => Promise<unknown>;
  showMessageBox: (options: { message: string }) => Promise<unknown>;
  writeStderr: (text: string) => void;
};

export async function showInstanceLockHeldNotice(
  holder: InstanceLockRecord,
  deps: InstanceLockHeldNoticeDeps
): Promise<void> {
  const message = describeInstanceLockHolder(holder);
  if (isWindowRevealSuppressed(deps.argv, { isPackaged: deps.isPackaged })) {
    deps.writeStderr(`${message}\n`);
    return;
  }
  await deps.whenReady();
  await deps.showMessageBox({ message });
}
