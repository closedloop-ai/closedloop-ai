import {
  type DbHostExitError,
  findDbHostExitError,
} from "../../../shared/db-host-exit-error.js";

export const DB_HOST_EXIT_MAX_ATTEMPTS = 3;

export type DbHostExitRedriveOptions = {
  readonly label: string;
  readonly log?: (message: string) => void;
  readonly maxAttempts?: number;
};

export async function redriveOnDbHostExit<T>(
  work: () => Promise<T>,
  options: DbHostExitRedriveOptions
): Promise<T> {
  const maxAttempts = Math.max(
    1,
    Math.floor(options.maxAttempts ?? DB_HOST_EXIT_MAX_ATTEMPTS)
  );
  let attempt = 1;
  for (;;) {
    try {
      return await work();
    } catch (error) {
      const exit = findDbHostExitError(error);
      if (exit?.restartScheduled !== true || attempt >= maxAttempts) {
        throw error;
      }
      attempt++;
      options.log?.(
        describeDbHostExitRedrive(options.label, exit, attempt, maxAttempts)
      );
    }
  }
}

export function describeDbHostExitRedrive(
  label: string,
  error: DbHostExitError,
  attempt: number,
  maxAttempts: number
): string {
  return `${label}: db-host exited (code: ${error.exitCode ?? "null"}) mid-op; re-driving against the replacement host (attempt ${attempt}/${maxAttempts})`;
}
