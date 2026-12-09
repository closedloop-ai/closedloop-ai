import type { LogEntry, LogLevel } from "./gateway-logger.js";
import { PreInitLogBuffer } from "./pre-init-log-buffer.js";

export type DurableLogLevel = LogLevel | "debug";

export type DurableLogSink = (level: DurableLogLevel, line: string) => void;

const DURABLE_LOG_LEVELS: Record<DurableLogLevel, true> = {
  info: true,
  warn: true,
  error: true,
  debug: true,
};

export function isDurableLogLevel(value: unknown): value is DurableLogLevel {
  return typeof value === "string" && Object.hasOwn(DURABLE_LOG_LEVELS, value);
}

export const MAX_PREINIT_BUFFERED_LINES = 500;
export const PERSISTED_GATEWAY_ENTRY_PREFIX = "closedloop-gateway-log ";
const FIRST_PRINTABLE_CODEPOINT = 0x20;
const DELETE_CODEPOINT = 0x7f;

let durableLogSink: DurableLogSink | null = null;
let localDurableTransport: DurableLogSink | null = null;
let preInitDrained = false;
const preInitLog = new PreInitLogBuffer<DurableLogLevel>(
  MAX_PREINIT_BUFFERED_LINES
);

export function installLocalDurableTransport(transport: DurableLogSink): void {
  localDurableTransport = transport;
}

export function drainPreInitLogToLocalTransport(): void {
  if (localDurableTransport) {
    drainPreInitLogInto(localDurableTransport);
  }
}

export function writeGatewayLogEntry(entry: LogEntry): void {
  const line = `${PERSISTED_GATEWAY_ENTRY_PREFIX}${JSON.stringify(entry)}`;
  writeDurableLine(entry.level, line);
}

export function writePersistentLog(
  level: DurableLogLevel,
  tag: string,
  message: string
): void {
  writeDurableLine(level, `[${tag}] ${message}`);
}

function writeDurableLine(level: DurableLogLevel, line: string): void {
  if (preInitLog.capture(level, line)) {
    return;
  }
  if (durableLogSink) {
    durableLogSink(level, line);
    return;
  }
  localDurableTransport?.(level, line);
}

export function routeDurableLogsToSink(sink: DurableLogSink | null): void {
  durableLogSink = sink;
  if (sink) {
    drainPreInitLogInto(sink);
  }
}

export function writeRelayedDurableLog(level: unknown, line: string): void {
  const known = isDurableLogLevel(level);
  const prefix = known
    ? ""
    : `[persistent-log] relayed line carried an unusable level (${describeUnusableLevel(level)}); recorded at warn — `;
  writeDurableLine(known ? level : "warn", toSingleLogLine(prefix + line));
}

function describeUnusableLevel(level: unknown): string {
  return typeof level === "string"
    ? JSON.stringify(level.slice(0, 32))
    : typeof level;
}

function toSingleLogLine(line: string): string {
  let collapsed = "";
  for (const character of line) {
    const code = character.codePointAt(0) ?? 0;
    collapsed +=
      code < FIRST_PRINTABLE_CODEPOINT || code === DELETE_CODEPOINT
        ? " "
        : character;
  }
  return collapsed;
}

function drainPreInitLogInto(sink: DurableLogSink): void {
  if (preInitDrained) {
    return;
  }
  preInitDrained = true;
  const buffered = preInitLog.drain();
  for (const entry of buffered) {
    sink(entry.level, entry.line);
  }
  const dropped = preInitLog.dropped;
  if (dropped > 0) {
    sink(
      "warn",
      `[persistent-log] ${dropped} durable line(s) exceeded the ${MAX_PREINIT_BUFFERED_LINES}-line pre-init buffer and were dropped; the ${buffered.length} earliest were kept`
    );
  }
}
