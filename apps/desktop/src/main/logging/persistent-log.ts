import fs from "node:fs";
import path from "node:path";
import electron from "electron";
import electronLog from "electron-log/main.js";
import {
  BUILD_APP_VERSION,
  BUILD_COMMIT_HASH,
} from "../../shared/build-info.js";
import {
  type DurableLogLevel,
  drainPreInitLogToLocalTransport,
  installLocalDurableTransport,
  PERSISTED_GATEWAY_ENTRY_PREFIX,
  writePersistentLog,
} from "./durable-log-sink.js";
import type { LogEntry, LogLevel } from "./gateway-logger.js";
import {
  formatDesktopBootLine,
  type MainLogLocationInput,
  resolveMainLogDirectory,
} from "./main-log-location.js";

const MAIN_LOG_FILE_NAME = "main.log";
const MAIN_LOG_MAX_SIZE_BYTES = 5 * 1024 * 1024;
const DEFAULT_PREVIOUS_SESSION_TAIL_LINES = 200;
const LOG_TAIL_READ_CHUNK_BYTES = 64 * 1024;
const LOG_TAIL_MAX_BYTES = 512 * 1024;
const ELECTRON_LOG_PREFIX_RE =
  /^\[\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}\] \[[^\]]+\]\s*/;
const { app, shell } = electron;
disableElectronLogConsoleTransport();
installLocalDurableTransport(writeToElectronLogFile);

type ElectronLogFile = {
  path: string;
  clear(): boolean;
};

let initialized = false;

export function initializePersistentLogging(
  location?: MainLogLocationInput
): void {
  if (initialized) {
    return;
  }

  electronLog.initialize();
  disableElectronLogConsoleTransport();
  electronLog.transports.file.level = "debug";
  electronLog.transports.file.fileName = MAIN_LOG_FILE_NAME;
  const redirectedLogDir = location ? resolveMainLogDirectory(location) : null;
  if (redirectedLogDir) {
    electronLog.transports.file.resolvePathFn = () =>
      path.join(redirectedLogDir, MAIN_LOG_FILE_NAME);
  }
  electronLog.transports.file.maxSize = MAIN_LOG_MAX_SIZE_BYTES;
  electronLog.transports.file.archiveLogFn = (oldLogFile: ElectronLogFile) => {
    const parsed = path.parse(oldLogFile.path);
    const archivedPath = path.join(
      parsed.dir,
      `${parsed.name}.old${parsed.ext}`
    );
    try {
      fs.rmSync(archivedPath, { force: true });
      fs.renameSync(oldLogFile.path, archivedPath);
    } catch {
      oldLogFile.clear();
    }
  };

  initialized = true;
  drainPreInitLogToLocalTransport();
}

export function getMainLogFilePath(): string {
  return electronLog.transports.file.getFile().path;
}

export function describeDesktopBootIdentity(): string {
  return formatDesktopBootLine({
    userDataPath: app.getPath("userData"),
    appDataPath: app.getPath("appData"),
    appName: app.getName(),
    buildAppVersion: BUILD_APP_VERSION,
    buildCommitHash: BUILD_COMMIT_HASH,
    electronVersion: process.versions.electron ?? "unknown",
    logFilePath: getMainLogFilePath(),
  });
}

export async function openMainLogFile(): Promise<
  { ok: true } | { ok: false; error: string }
> {
  const result = await shell.openPath(ensureMainLogFile());
  return result ? { ok: false, error: result } : { ok: true };
}

export async function readPreviousSessionLogTail(
  limit = DEFAULT_PREVIOUS_SESSION_TAIL_LINES,
  filePath = getMainLogFilePath()
): Promise<LogEntry[]> {
  if (limit <= 0) {
    return [];
  }

  let content: string;
  try {
    content = await readLogTailContent(filePath, limit);
  } catch (error) {
    if (!isNodeErrorCode(error, "ENOENT")) {
      const message = error instanceof Error ? error.message : String(error);
      writePersistentLog(
        "warn",
        "persistent-log",
        `Unable to read previous log tail: ${message}`
      );
    }
    return [];
  }

  return parsePreviousSessionLogTail(content, limit);
}

export function parsePreviousSessionLogTail(
  content: string,
  limit: number
): LogEntry[] {
  const rows = content
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .slice(-Math.max(0, limit));

  return rows.map(parsePreviousSessionLogLine);
}

export function parsePreviousSessionLogLine(line: string): LogEntry {
  const gatewayEntryIndex = line.indexOf(PERSISTED_GATEWAY_ENTRY_PREFIX);
  if (gatewayEntryIndex >= 0) {
    const raw = line.slice(
      gatewayEntryIndex + PERSISTED_GATEWAY_ENTRY_PREFIX.length
    );
    try {
      const parsed = JSON.parse(raw) as Partial<LogEntry>;
      if (
        typeof parsed.timestamp === "string" &&
        isLogLevel(parsed.level) &&
        typeof parsed.tag === "string" &&
        typeof parsed.message === "string"
      ) {
        return {
          timestamp: parsed.timestamp,
          level: parsed.level,
          tag: parsed.tag,
          message: parsed.message,
          session: "previous",
        };
      }
    } catch {}
  }

  return {
    timestamp: new Date().toISOString(),
    level: "info",
    tag: "desktop",
    message: line.replace(ELECTRON_LOG_PREFIX_RE, ""),
    session: "previous",
  };
}

function writeToElectronLogFile(level: DurableLogLevel, line: string): void {
  try {
    ensureMainLogDirectory();
    if (level === "error") {
      electronLog.error(line);
    } else if (level === "warn") {
      electronLog.warn(line);
    } else if (level === "debug") {
      electronLog.debug(line);
    } else {
      electronLog.info(line);
    }
  } catch {}
}

function disableElectronLogConsoleTransport(): void {
  electronLog.transports.console.level = false;
  electronLog.transports.console.writeFn = () => undefined;
}

function ensureMainLogFile(): string {
  const filePath = getMainLogFilePath();
  ensureMainLogDirectory(filePath);
  fs.closeSync(fs.openSync(filePath, "a"));
  return filePath;
}

function ensureMainLogDirectory(filePath = getMainLogFilePath()): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
}

async function readLogTailContent(
  filePath: string,
  limit: number
): Promise<string> {
  const file = await fs.promises.open(filePath, "r");
  try {
    const stats = await file.stat();
    if (stats.size === 0) {
      return "";
    }

    const chunks: Buffer[] = [];
    let position = stats.size;
    let bytesReadTotal = 0;
    let lineBreakCount = 0;
    while (
      position > 0 &&
      bytesReadTotal < LOG_TAIL_MAX_BYTES &&
      lineBreakCount <= limit
    ) {
      const remainingBudget = LOG_TAIL_MAX_BYTES - bytesReadTotal;
      const readSize = Math.min(
        LOG_TAIL_READ_CHUNK_BYTES,
        position,
        remainingBudget
      );
      position -= readSize;
      const buffer = Buffer.allocUnsafe(readSize);
      const { bytesRead } = await file.read(buffer, 0, readSize, position);
      if (bytesRead === 0) {
        break;
      }

      const chunk = buffer.subarray(0, bytesRead);
      chunks.unshift(chunk);
      bytesReadTotal += bytesRead;
      lineBreakCount += countLineBreaks(chunk);
    }

    return Buffer.concat(chunks).toString("utf8");
  } finally {
    await file.close();
  }
}

function countLineBreaks(chunk: Buffer): number {
  let count = 0;
  for (const byte of chunk) {
    if (byte === 10) {
      count++;
    }
  }
  return count;
}

function isLogLevel(value: unknown): value is LogLevel {
  return value === "info" || value === "warn" || value === "error";
}

function isNodeErrorCode(error: unknown, code: string): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    (error as NodeJS.ErrnoException).code === code
  );
}

export { electronLog };
