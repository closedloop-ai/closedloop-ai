export const DEFAULT_API_TIMEOUT_MS = 60_000;

export const API_NO_RESPONSE_STATUS = 0;

export const API_TIMEOUT_ERROR_CODE = "client_request_timeout";

export const API_TIMEOUT_ERROR_MESSAGE =
  "The request timed out before the server responded.";

export type ApiRequestOptions = RequestInit & {
  timeoutMs?: number | null;
};

export type ApiRequestDeadline = {
  readonly signal: AbortSignal | undefined;
  readonly remainingMs: () => number | null;
  readonly timedOut: () => boolean;
  readonly dispose: () => void;
};

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

export function startApiRequestDeadline(
  options?: ApiRequestOptions
): ApiRequestDeadline {
  const callerSignal = options?.signal ?? undefined;
  const requested =
    options?.timeoutMs === undefined
      ? DEFAULT_API_TIMEOUT_MS
      : options.timeoutMs;
  const timeoutMs = requested === null ? null : Math.max(1, requested);

  if (timeoutMs === null) {
    return {
      signal: callerSignal,
      remainingMs: () => null,
      timedOut: () => false,
      dispose: () => {},
    };
  }

  const controller = new AbortController();
  const expiresAt = Date.now() + timeoutMs;
  let timedOut = false;
  let timer: ReturnType<typeof globalThis.setTimeout> | undefined =
    globalThis.setTimeout(() => {
      timer = undefined;
      timedOut = true;
      controller.abort();
    }, timeoutMs);

  const forwardCallerAbort = () => {
    controller.abort(callerSignal?.reason);
  };

  if (callerSignal) {
    if (callerSignal.aborted) {
      forwardCallerAbort();
    } else {
      callerSignal.addEventListener("abort", forwardCallerAbort, {
        once: true,
      });
    }
  }

  return {
    signal: controller.signal,
    remainingMs: () => Math.max(1, expiresAt - Date.now()),
    timedOut: () => timedOut,
    dispose: () => {
      if (timer !== undefined) {
        globalThis.clearTimeout(timer);
        timer = undefined;
      }
      callerSignal?.removeEventListener("abort", forwardCallerAbort);
    },
  };
}

export function toRequestInit(
  options: ApiRequestOptions | undefined,
  deadline: ApiRequestDeadline
): ApiRequestOptions {
  const init: ApiRequestOptions = {
    ...options,
    timeoutMs: deadline.remainingMs(),
  };
  if (deadline.signal) {
    init.signal = deadline.signal;
  }
  return init;
}

function abortError(): Error {
  const error = new Error("The operation was aborted.");
  error.name = "AbortError";
  return error;
}

export async function raceRequestDeadline<T>(
  work: Promise<T>,
  deadline: ApiRequestDeadline
): Promise<T> {
  const { signal } = deadline;
  if (!signal) {
    return await work;
  }
  if (signal.aborted) {
    throw abortError();
  }

  let onAbort: () => void = () => {};
  const aborted = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(abortError());
    signal.addEventListener("abort", onAbort, { once: true });
  });

  try {
    return await Promise.race([work, aborted]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}
