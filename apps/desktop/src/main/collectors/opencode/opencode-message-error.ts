import { asRecord, extractErrorMessage } from "../parsing/parser-utils.js";
import type { NormalizedApiError } from "../types.js";

const OPENCODE_ABORTED_ERROR_NAME = "MessageAbortedError";

export function opencodeMessageApiError(
  error: unknown,
  timestamp: string | null
): NormalizedApiError | null {
  const record = asRecord(error);
  if (record.name === OPENCODE_ABORTED_ERROR_NAME) {
    return null;
  }
  const message =
    extractErrorMessage(error) ??
    extractErrorMessage(record.data) ??
    extractErrorMessage(record.name);
  return message ? { type: "error", message, timestamp } : null;
}
