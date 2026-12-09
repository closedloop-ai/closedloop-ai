import { z } from "zod";
import { log } from "./log";
import { flushLogsWithDeadline } from "./shutdown";

export type EnvSource = Readonly<Record<string, string | undefined>>;

export type EnvIssue = { key: string; message: string };

export class EnvValidationError extends Error {
  readonly issues: readonly EnvIssue[];

  constructor(service: string, issues: readonly EnvIssue[]) {
    super(
      `Invalid ${service} environment: ${issues.map((issue) => issue.key).join(", ")}`
    );
    this.name = "EnvValidationError";
    this.issues = issues;
  }
}

export function envIssuesFrom(
  issues: readonly { path: readonly PropertyKey[]; message: string }[]
): EnvIssue[] {
  return issues.map((issue) => ({
    key: String(issue.path[0] ?? "env"),
    message: issue.message,
  }));
}

export type FatalExitDeps = {
  exit: (code: number) => void;
  flushLogs: () => Promise<void>;
};

export type EnvInvalidLog = { message: string; event: string };

export async function loadEnvOrExit<T>(
  parse: () => T,
  invalid: EnvInvalidLog,
  deps: FatalExitDeps = {
    exit: (code) => process.exit(code),
    flushLogs: flushLogsWithDeadline,
  }
): Promise<T | undefined> {
  try {
    return parse();
  } catch (error) {
    const issues =
      error instanceof EnvValidationError
        ? error.issues
        : [{ key: "env", message: "unexpected validation failure" }];
    log.error(invalid.message, { event: invalid.event, fatal: true, issues });
    await deps.flushLogs();
    deps.exit(1);
    return undefined;
  }
}

export const blankAsUndefined = (value: unknown): unknown =>
  typeof value === "string" && value.trim() === "" ? undefined : value;

export const exactOriginListSchema = (key: string) =>
  z
    .preprocess(blankAsUndefined, z.string().optional())
    .transform((raw, ctx): readonly string[] => {
      const origins = (raw ?? "")
        .split(",")
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0);
      if (!origins.every(isExactOrigin)) {
        ctx.addIssue({
          code: "custom",
          message: `${key} entries must be bare origins (scheme://host[:port])`,
        });
        return z.NEVER;
      }
      return origins;
    });

function isExactOrigin(value: string): boolean {
  return URL.canParse(value) && new URL(value).origin === value;
}
