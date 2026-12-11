export const DB_HOST_SHUTTING_DOWN_STATUS = "desktop:db-host:shutting-down";

export type DbHostShuttingDownResult = {
  readonly status: typeof DB_HOST_SHUTTING_DOWN_STATUS;
};

export const DB_HOST_SHUTTING_DOWN_RESULT: DbHostShuttingDownResult =
  Object.freeze({
    status: DB_HOST_SHUTTING_DOWN_STATUS,
  });

export const DB_HOST_SHUTTING_DOWN_MESSAGE =
  "db-host is closed — shutting down; read abandoned";

export function isDbHostShuttingDownResult(
  value: unknown
): value is DbHostShuttingDownResult {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { status?: unknown }).status === DB_HOST_SHUTTING_DOWN_STATUS
  );
}

export function rejectIfDbHostShuttingDown<TResult>(
  value: TResult | DbHostShuttingDownResult
): TResult {
  if (isDbHostShuttingDownResult(value)) {
    throw new Error(DB_HOST_SHUTTING_DOWN_MESSAGE);
  }
  return value as TResult;
}

export type DbGuardedChannel =
  | `desktop:db:${string}`
  | `desktop:shared-agent-sessions:${string}`
  | `desktop:shared-branches:${string}`;

export type NotDbGuarded<TChannel extends string> =
  TChannel extends DbGuardedChannel ? never : unknown;
