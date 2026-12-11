import os from "node:os";
import path from "node:path";

export function resolveInstanceLockPath(
  homeDir: string = os.homedir()
): string {
  return path.join(homeDir, ".closedloop", "instance.lock");
}
