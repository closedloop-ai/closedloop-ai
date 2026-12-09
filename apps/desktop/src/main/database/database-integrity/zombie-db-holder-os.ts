import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { ReapZombieDbHoldersDeps } from "./zombie-db-holder-reaper.js";

const execFileAsync = promisify(execFile);

const WHITESPACE_RE = /\s+/;

async function lsofHolderPids(paths: string[]): Promise<number[]> {
  if (paths.length === 0) {
    return [];
  }
  let stdout = "";
  try {
    const result = await execFileAsync("lsof", ["-t", "--", ...paths], {
      timeout: 5000,
      maxBuffer: 1024 * 1024,
      env: { ...process.env, LC_ALL: "C" },
    });
    stdout = result.stdout;
  } catch (error) {
    const e = error as NodeJS.ErrnoException & { stdout?: string };
    if (e.code === "ENOENT") {
      throw error;
    }
    stdout = e.stdout ?? "";
  }
  const pids = new Set<number>();
  for (const line of stdout.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) {
      continue;
    }
    const pid = Number.parseInt(trimmed, 10);
    if (Number.isInteger(pid) && pid > 0) {
      pids.add(pid);
    }
  }
  return [...pids];
}

async function psDescribe(
  pid: number
): Promise<{ stat: string; command: string } | null> {
  let stdout = "";
  try {
    const result = await execFileAsync(
      "ps",
      ["-o", "stat=", "-o", "command=", "-p", String(pid)],
      {
        timeout: 5000,
        maxBuffer: 256 * 1024,
        env: { ...process.env, LC_ALL: "C" },
      }
    );
    stdout = result.stdout;
  } catch (error) {
    const e = error as NodeJS.ErrnoException & { stdout?: string };
    if (e.code === "ENOENT") {
      throw error;
    }
    stdout = e.stdout ?? "";
  }
  const line = stdout.split("\n").find((l) => l.trim().length > 0);
  if (!line) {
    return null;
  }
  const trimmed = line.trim();
  const firstSpace = trimmed.search(WHITESPACE_RE);
  if (firstSpace === -1) {
    return { stat: trimmed, command: "" };
  }
  return {
    stat: trimmed.slice(0, firstSpace),
    command: trimmed.slice(firstSpace + 1).trim(),
  };
}

function sigkill(pid: number): Promise<boolean> {
  try {
    process.kill(pid, "SIGKILL");
    return Promise.resolve(true);
  } catch (error) {
    const e = error as NodeJS.ErrnoException;
    return Promise.resolve(e.code === "ESRCH");
  }
}

export function buildZombieDbHolderOsDeps(
  platform: NodeJS.Platform,
  log: (message: string) => void,
  currentPid: number = process.pid
): Pick<
  ReapZombieDbHoldersDeps,
  | "listHolderPids"
  | "describeProcess"
  | "killProcess"
  | "currentPid"
  | "delay"
  | "log"
> | null {
  if (platform !== "darwin" && platform !== "linux") {
    return null;
  }
  return {
    listHolderPids: lsofHolderPids,
    describeProcess: psDescribe,
    killProcess: sigkill,
    currentPid,
    delay: (ms: number) =>
      new Promise<void>((resolve) => setTimeout(resolve, ms)),
    log,
  };
}
