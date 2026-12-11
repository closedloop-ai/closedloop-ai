import type { JsonObject } from "@repo/api/src/types/common";
import type {
  FriendlyErrorDetails,
  FriendlyErrorOutput,
} from "@repo/api/src/types/friendly-error";
import { resolveFriendlyError } from "@repo/api/src/types/friendly-error";
import { API_TIMEOUT_ERROR_CODE } from "./api-timeout";

export type ApiErrorOptions = {
  code?: string;
  data?: unknown;
  details?: JsonObject;
  timestamp?: string;
};

export class ApiError extends Error {
  readonly name = "ApiError";
  readonly status: number;
  readonly code?: string;
  readonly details?: JsonObject;
  readonly timestamp?: string;
  readonly data?: unknown;

  constructor(
    message: string,
    status: number,
    codeOrOptions?: string | ApiErrorOptions,
    data?: unknown
  ) {
    super(message);
    this.status = status;
    if (typeof codeOrOptions === "object" && codeOrOptions !== null) {
      this.code = codeOrOptions.code;
      this.details = codeOrOptions.details;
      this.timestamp = codeOrOptions.timestamp;
      this.data = codeOrOptions.data;
      return;
    }
    this.code = codeOrOptions;
    this.data = data;
  }

  isClientError(): boolean {
    return this.status >= 400 && this.status < 500;
  }

  isServerError(): boolean {
    return this.status >= 500;
  }

  isNotFound(): boolean {
    return this.status === 404;
  }

  isUnauthorized(): boolean {
    return this.status === 401;
  }

  isForbidden(): boolean {
    return this.status === 403;
  }

  isServiceUnavailable(): boolean {
    return this.status === 503;
  }

  isTimeout(): boolean {
    return this.code === API_TIMEOUT_ERROR_CODE;
  }
}

export function getErrorMessage(error: unknown): string {
  if (error instanceof ApiError || error instanceof Error) {
    return error.message;
  }
  return "An unexpected error occurred";
}

export function getFriendlyError(error: unknown): FriendlyErrorOutput {
  if (error instanceof ApiError) {
    if (error.isTimeout()) {
      return {
        ...API_TIMEOUT_FRIENDLY_ERROR,
        code: error.code,
        timestamp: error.timestamp,
        technicalDetails: buildTimeoutTechnicalDetails(error),
      };
    }
    return resolveFriendlyError({
      code: error.code,
      details: error.details,
      message: error.message,
      timestamp: error.timestamp,
    });
  }
  if (error instanceof Error) {
    return resolveFriendlyError({ message: error.message });
  }
  return resolveFriendlyError({ message: "An unexpected error occurred" });
}

const API_TIMEOUT_FRIENDLY_ERROR: FriendlyErrorDetails = {
  title: "We stopped waiting",
  description:
    "This took longer than expected, so we stopped waiting for a response. It may still be finishing.",
  remediation: [
    "Give it a moment, then refresh to see whether it completed.",
    "Try again if nothing changed.",
  ],
};

function buildTimeoutTechnicalDetails(error: ApiError): JsonObject {
  const details: JsonObject = { message: error.message };
  if (error.code !== undefined) {
    details.code = error.code;
  }
  if (error.timestamp !== undefined) {
    details.timestamp = error.timestamp;
  }
  return details;
}
