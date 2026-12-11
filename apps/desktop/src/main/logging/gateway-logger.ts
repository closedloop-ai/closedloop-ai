import { isBrokenPipeError } from "../../shared/broken-pipe.js";
import { writeGatewayLogEntry } from "./durable-log-sink.js";

export type LogLevel = "info" | "warn" | "error";
export type LogSession = "current" | "previous";
export type LogMessageFactory = string | (() => string);

export type ConsoleSink = Pick<Console, "log" | "warn" | "error">;

export const ConsoleChannel = {
  Stdout: "stdout",
  Stderr: "stderr",
} as const;
export type ConsoleChannel =
  (typeof ConsoleChannel)[keyof typeof ConsoleChannel];

export type ConsoleStream = {
  on: (event: "error", listener: (error: unknown) => void) => unknown;
};

export type LogEntry = {
  timestamp: string;
  level: LogLevel;
  tag: string;
  message: string;
  session?: LogSession;
};

const MAX_BUFFER_SIZE = 500;

export class GatewayLogger {
  private verbose = false;
  private readonly buffer: LogEntry[] = [];
  private onChange?: (entries: LogEntry[]) => void;
  private lastMessage = "";
  private readonly closedChannels = new Set<ConsoleChannel>();
  private persistentSinkFailed = false;

  constructor(
    private readonly persistentSink = writeGatewayLogEntry,
    private readonly consoleSink: ConsoleSink = console
  ) {}

  closeConsoleEgress(channel?: ConsoleChannel): void {
    if (channel) {
      this.closedChannels.add(channel);
      return;
    }
    this.closedChannels.add(ConsoleChannel.Stdout);
    this.closedChannels.add(ConsoleChannel.Stderr);
  }

  isConsoleEgressClosed(channel?: ConsoleChannel): boolean {
    if (channel) {
      return this.closedChannels.has(channel);
    }
    return (
      this.closedChannels.has(ConsoleChannel.Stdout) &&
      this.closedChannels.has(ConsoleChannel.Stderr)
    );
  }

  setVerbose(enabled: boolean): void {
    if (this.verbose === enabled) {
      return;
    }
    this.verbose = enabled;
    this.info(
      "logger",
      enabled ? "Verbose logging enabled" : "Verbose logging disabled"
    );
  }

  isVerbose(): boolean {
    return this.verbose;
  }

  setOnChange(cb: (entries: LogEntry[]) => void): void {
    this.onChange = cb;
  }

  info(tag: string, message: string): void {
    this.log("info", tag, message);
  }

  warn(tag: string, message: string): void {
    this.log("warn", tag, message);
  }

  error(tag: string, message: string): void {
    this.log("error", tag, message);
  }

  debug(tag: string, message: LogMessageFactory): void {
    if (!this.verbose) {
      return;
    }
    this.log("info", tag, typeof message === "function" ? message() : message);
  }

  getEntries(): LogEntry[] {
    return [...this.buffer];
  }

  clear(): void {
    this.buffer.length = 0;
    this.lastMessage = "";
    this.notifyChange([]);
  }

  seedPreviousSessionEntries(entries: LogEntry[]): void {
    if (entries.length === 0) {
      return;
    }

    const previousEntries = entries.map((entry) => ({
      ...entry,
      session: "previous" as const,
    }));
    this.buffer.push(...previousEntries);
    if (this.buffer.length > MAX_BUFFER_SIZE) {
      this.buffer.splice(0, this.buffer.length - MAX_BUFFER_SIZE);
    }
    this.notifyChange([...this.buffer]);
  }

  private log(level: LogLevel, tag: string, message: string): void {
    const key = `${level}:${tag}:${message}`;
    if (key === this.lastMessage) {
      return;
    }
    this.lastMessage = key;

    const now = new Date();
    const ts = now.toISOString();
    const entry: LogEntry = {
      timestamp: ts,
      level,
      tag,
      message,
      session: "current",
    };

    this.buffer.push(entry);
    if (this.buffer.length > MAX_BUFFER_SIZE) {
      this.buffer.splice(0, this.buffer.length - MAX_BUFFER_SIZE);
    }

    const short = now.toLocaleTimeString("en-US", {
      hour12: false,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      fractionalSecondDigits: 3,
    });
    const prefix = `[${tag}][${short}]`;
    this.writeToConsole(level, prefix, message);

    this.writeToPersistentSink(entry);
    this.notifyChange([...this.buffer]);
  }

  private writeToPersistentSink(entry: LogEntry): void {
    try {
      this.persistentSink(entry);
    } catch (error: unknown) {
      if (this.persistentSinkFailed) {
        return;
      }
      this.persistentSinkFailed = true;
      const reason = error instanceof Error ? error.message : String(error);
      this.writeToConsole(
        "error",
        "[logger]",
        `persistent log sink failed; entries are in-memory only: ${reason}`
      );
    }
  }

  private notifyChange(entries: LogEntry[]): void {
    try {
      this.onChange?.(entries);
    } catch {}
  }

  private writeToConsole(
    level: LogLevel,
    prefix: string,
    message: string
  ): void {
    const channel =
      level === "info" ? ConsoleChannel.Stdout : ConsoleChannel.Stderr;
    if (this.closedChannels.has(channel)) {
      return;
    }
    try {
      if (level === "error") {
        this.consoleSink.error(prefix, message);
      } else if (level === "warn") {
        this.consoleSink.warn(prefix, message);
      } else {
        this.consoleSink.log(prefix, message);
      }
    } catch (error: unknown) {
      if (isBrokenPipeError(error)) {
        this.closedChannels.add(channel);
      }
    }
  }
}

export const gatewayLog = new GatewayLogger();

export function installConsoleStreamErrorGuard(
  streams: { channel: ConsoleChannel; stream: ConsoleStream }[],
  logger: GatewayLogger = gatewayLog
): void {
  for (const { channel, stream } of streams) {
    if (guardedStreams.has(stream)) {
      continue;
    }
    guardedStreams.add(stream);
    stream.on("error", (error: unknown) => {
      if (isBrokenPipeError(error)) {
        logger.closeConsoleEgress(channel);
        return;
      }
      const message = error instanceof Error ? error.message : String(error);
      logger.warn("logger", `${channel} stream error: ${message}`);
    });
  }
}

const guardedStreams = new WeakSet<ConsoleStream>();
