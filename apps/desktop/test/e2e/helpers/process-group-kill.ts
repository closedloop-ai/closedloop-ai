import { type ChildProcess, execFileSync } from "node:child_process";

export function killProcessGroup(
  child: ChildProcess | undefined,
  groupId: number | undefined
): void {
  if (groupId) {
    try {
      process.kill(-groupId, "SIGKILL");
      return;
    } catch {}
  }
  child?.kill("SIGKILL");
}

export function captureProcessGroupId(
  child: ChildProcess | undefined
): number | undefined {
  const pid = child?.pid;
  if (!pid || process.platform === "win32") {
    return undefined;
  }
  try {
    const pgid = execFileSync("ps", ["-o", "pgid=", "-p", String(pid)], {
      encoding: "utf8",
    });
    return Number.parseInt(pgid.trim(), 10) === pid ? pid : undefined;
  } catch {
    return undefined;
  }
}
