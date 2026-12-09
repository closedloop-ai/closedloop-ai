export const DbHostShutdownReason = {
  Exited: "exited",
  Closed: "closed",
  Closing: "closing",
} as const;
export type DbHostShutdownReason =
  (typeof DbHostShutdownReason)[keyof typeof DbHostShutdownReason];

export class DbHostShutdownError extends Error {
  readonly reason: DbHostShutdownReason;

  constructor(reason: DbHostShutdownReason, message: string) {
    super(message);
    this.name = "DbHostShutdownError";
    this.reason = reason;
  }
}

export function isGracefulDbHostExitCode(code: number | null): boolean {
  return code === 0 || code === null;
}

const DB_HOST_CLOSED_MESSAGE = /^db-host is clos(?:ed|ing) \(op: /;

export function isDbHostShutdownError(error: unknown): boolean {
  if (error instanceof DbHostShutdownError) {
    return true;
  }
  if (!(error instanceof Error)) {
    return false;
  }
  return (
    error.name === "DbHostShutdownError" ||
    DB_HOST_CLOSED_MESSAGE.test(error.message)
  );
}

export const DB_HOST_SHUTDOWN_ABANDON_REASON =
  "db-host shutting down; resumes on next launch";
