import fs from "node:fs";
import path from "node:path";
import type {
  DurableLogLevel,
  DurableLogSink,
} from "../main/logging/durable-log-sink.js";

const DAEMON_LOG_DIR_NAME = "logs";
const DAEMON_LOG_FILE_NAME = "daemon.log";
const DAEMON_LOG_FILE_MODE = 0o600;
const DAEMON_LOG_DIR_MODE = 0o700;
const DAEMON_LOG_MAX_BYTES = 10 * 1024 * 1024;

export function resolveDaemonLogPath(dataDir: string): string {
  return path.join(dataDir, DAEMON_LOG_DIR_NAME, DAEMON_LOG_FILE_NAME);
}

export type DaemonLogFile = {
  path: string;
  sink: DurableLogSink;
  close(): void;
};

export function openDaemonLogFile(
  dataDir: string,
  options: { maxBytes?: number; now?: () => Date } = {}
): DaemonLogFile {
  const logPath = resolveDaemonLogPath(dataDir);
  const maxBytes = options.maxBytes ?? DAEMON_LOG_MAX_BYTES;
  const now = options.now ?? (() => new Date());
  fs.mkdirSync(path.dirname(logPath), {
    recursive: true,
    mode: DAEMON_LOG_DIR_MODE,
  });
  let fd: number | null = openForAppend(logPath);
  let bytes = fs.fstatSync(fd).size;

  const rotateIfFull = (open: number): number => {
    if (bytes < maxBytes) {
      return open;
    }
    fs.closeSync(open);
    fs.renameSync(logPath, `${logPath}.1`);
    bytes = 0;
    return openForAppend(logPath);
  };

  return {
    path: logPath,
    sink: (level: DurableLogLevel, line: string) => {
      if (fd === null) {
        return;
      }
      try {
        fd = rotateIfFull(fd);
        const text = `${now().toISOString()} [${level}] ${line}\n`;
        bytes += fs.writeSync(fd, text);
      } catch {}
    },
    close: () => {
      if (fd !== null) {
        fs.closeSync(fd);
        fd = null;
      }
    },
  };
}

function openForAppend(logPath: string): number {
  return fs.openSync(logPath, "a", DAEMON_LOG_FILE_MODE);
}
