import fs from "node:fs";
import { cliNoLog } from "../daemon-cli-copy.js";
import { resolveDaemonLogPath } from "../daemon-log-file.js";
import { type CliContext, CliExitCode } from "./cli-context.js";

const LOG_TAIL_LINES = 200;
const LOG_TAIL_BYTES = 256 * 1024;

export function runLogsCommand(ctx: CliContext): CliExitCode {
  const logPath = resolveDaemonLogPath(ctx.resolveDataDir());
  const tail = readTail(logPath);
  if (tail === null) {
    ctx.err(cliNoLog(logPath));
    return CliExitCode.Failure;
  }
  for (const line of tail) {
    ctx.out(line);
  }
  return CliExitCode.Success;
}

function readTail(logPath: string): string[] | null {
  let descriptor: number;
  try {
    descriptor = fs.openSync(logPath, "r");
  } catch {
    return null;
  }
  try {
    const { size } = fs.fstatSync(descriptor);
    const length = Math.min(size, LOG_TAIL_BYTES);
    const buffer = Buffer.alloc(length);
    fs.readSync(descriptor, buffer, 0, length, size - length);
    const lines = buffer.toString("utf8").split("\n");
    if (lines.at(-1) === "") {
      lines.pop();
    }
    if (size > length) {
      lines.shift();
    }
    return lines.slice(-LOG_TAIL_LINES);
  } finally {
    fs.closeSync(descriptor);
  }
}
