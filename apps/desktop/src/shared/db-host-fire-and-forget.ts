import { findDbHostExitError } from "./db-host-exit-error.js";
import { isDbHostShutdownError } from "./db-host-shutdown-error.js";
import { isDbStoreOpDeadlineError } from "./db-store-op-deadline-error.js";
import {
  describeStorageExhaustedWrite,
  storageReasonOf,
} from "./storage-exhaustion.js";
import {
  extractDbHostErrorMessage,
  isTransientDbHostErrorMessage,
} from "./transient-db-host-error.js";

export type DbHostFireAndForgetOptions = {
  readonly label: string;
  readonly log?: (message: string) => void;
};

export function dropOnDbHostLifecycleError(
  work: Promise<unknown>,
  options: DbHostFireAndForgetOptions
): void {
  work.catch((error: unknown) => {
    settleFireAndForgetDbHostError(error, options);
  });
}

export function settleFireAndForgetDbHostError(
  error: unknown,
  options: DbHostFireAndForgetOptions
): void {
  if (
    findDbHostExitError(error) !== null ||
    isDbHostShutdownError(error) ||
    isDbStoreOpDeadlineError(error) ||
    isTransientDbHostErrorMessage(extractDbHostErrorMessage(error))
  ) {
    options.log?.(describeDroppedDbHostWrite(options.label, error));
    return;
  }
  const storageReason = storageReasonOf(error);
  if (storageReason !== null) {
    options.log?.(describeStorageExhaustedWrite(options.label, storageReason));
    return;
  }
  throw error;
}

export function describeDroppedDbHostWrite(
  label: string,
  error: unknown
): string {
  const reason = error instanceof Error ? error.message : String(error);
  return `${label}: dropped by a db-host lifecycle event (${reason}); this write is best-effort and is not replayed`;
}
