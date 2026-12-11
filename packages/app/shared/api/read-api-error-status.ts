import { ApiError } from "./api-error";

export function readApiErrorStatus(error: unknown): number | null {
  if (!(error instanceof ApiError) || error.isTimeout()) {
    return null;
  }
  return Number.isInteger(error.status) &&
    error.status >= 100 &&
    error.status <= 599
    ? error.status
    : null;
}
