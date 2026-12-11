export const READ_CANCELLED_ERROR_NAME = "DesktopReadCancelledError";

export const READ_CANCELLED_ERROR_MESSAGE =
  "Desktop read cancelled by the caller.";

export const READ_CANCELLATION_TOKEN_MAX_LENGTH = 128;

export function isReadCancellationToken(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= READ_CANCELLATION_TOKEN_MAX_LENGTH
  );
}

export function readCancellationTokenOf(payload: unknown): string | undefined {
  if (typeof payload !== "object" || payload === null) {
    return;
  }
  const token = (payload as { cancellationToken?: unknown }).cancellationToken;
  return isReadCancellationToken(token) ? token : undefined;
}

export function isReadCancelledError(error: unknown): boolean {
  return error instanceof Error && error.name === READ_CANCELLED_ERROR_NAME;
}

export const DESKTOP_READ_CANCELLED_STATUS =
  "desktop:read-cancellation:cancelled";

export type DesktopReadCancelledResult = {
  readonly status: typeof DESKTOP_READ_CANCELLED_STATUS;
};

export const DESKTOP_READ_CANCELLED_RESULT: DesktopReadCancelledResult =
  Object.freeze({
    status: DESKTOP_READ_CANCELLED_STATUS,
  });

export const DESKTOP_READ_CANCELLED_MESSAGE =
  "desktop read cancelled by the caller; read abandoned";

export function isDesktopReadCancelledResult(
  value: unknown
): value is DesktopReadCancelledResult {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { status?: unknown }).status === DESKTOP_READ_CANCELLED_STATUS
  );
}

export function rejectIfReadCancelled<TResult>(
  value: TResult | DesktopReadCancelledResult
): TResult {
  if (isDesktopReadCancelledResult(value)) {
    throw new Error(DESKTOP_READ_CANCELLED_MESSAGE);
  }
  return value as TResult;
}

export class DesktopReadCancelledError extends Error {
  constructor() {
    super(READ_CANCELLED_ERROR_MESSAGE);
    this.name = READ_CANCELLED_ERROR_NAME;
  }
}
