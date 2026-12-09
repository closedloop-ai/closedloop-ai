import { describe, expect, it } from "vitest";
import { ApiError } from "../../api/api-error";
import {
  API_NO_RESPONSE_STATUS,
  API_TIMEOUT_ERROR_CODE,
  API_TIMEOUT_ERROR_MESSAGE,
} from "../../api/api-timeout";
import { createApiClient } from "../../api/create-api-client";
import {
  isResponseBackedError,
  MAX_TRANSIENT_QUERY_RETRIES,
  QUERY_RETRY_MAX_DELAY_MS,
  queryRetryDelay,
  shouldRetryQuery,
} from "../query-client";

class StatusBackedError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

describe("shouldRetryQuery", () => {
  it("does not retry a client-deadline timeout", () => {
    const error = new ApiError(API_TIMEOUT_ERROR_MESSAGE, 0, {
      code: API_TIMEOUT_ERROR_CODE,
    });
    expect(error.isTimeout()).toBe(true);
    expect(shouldRetryQuery(0, error)).toBe(false);
  });

  it("does not retry a 401 auth failure", () => {
    const error = new ApiError("Unauthorized", 401);
    expect(shouldRetryQuery(0, error)).toBe(false);
  });

  it("does not retry a 403 forbidden failure", () => {
    const error = new ApiError("Forbidden", 403);
    expect(shouldRetryQuery(0, error)).toBe(false);
  });

  it("does not retry other client errors (4xx)", () => {
    const error = new ApiError("Not found", 404);
    expect(shouldRetryQuery(0, error)).toBe(false);
  });

  it("does not retry server errors (5xx)", () => {
    const error = new ApiError("Server error", 500);
    expect(shouldRetryQuery(0, error)).toBe(false);
  });

  it("does not retry a non-ApiError that carries an HTTP status", () => {
    expect(shouldRetryQuery(0, new StatusBackedError("Forbidden", 403))).toBe(
      false
    );
    expect(shouldRetryQuery(0, new StatusBackedError("no token", 401))).toBe(
      false
    );
  });

  it("retries a status-zero transport error (no HTTP response)", () => {
    const error = new StatusBackedError("network down", 0);
    expect(shouldRetryQuery(0, error)).toBe(true);
    expect(shouldRetryQuery(MAX_TRANSIENT_QUERY_RETRIES, error)).toBe(false);
  });

  it("retries the shared client's status-0 ApiError up to the cap", async () => {
    const error = await clientTransportError();
    expect(shouldRetryQuery(0, error)).toBe(true);
    expect(shouldRetryQuery(MAX_TRANSIENT_QUERY_RETRIES - 1, error)).toBe(true);
    expect(shouldRetryQuery(MAX_TRANSIENT_QUERY_RETRIES, error)).toBe(false);
  });

  it("retries a bare network error up to the cap, then stops", () => {
    const error = new TypeError("Failed to fetch");
    expect(shouldRetryQuery(0, error)).toBe(true);
    expect(shouldRetryQuery(MAX_TRANSIENT_QUERY_RETRIES - 1, error)).toBe(true);
    expect(shouldRetryQuery(MAX_TRANSIENT_QUERY_RETRIES, error)).toBe(false);
    expect(shouldRetryQuery(MAX_TRANSIENT_QUERY_RETRIES + 1, error)).toBe(
      false
    );
  });
});

describe("isResponseBackedError", () => {
  it("recognizes an ApiError carrying an HTTP status", () => {
    expect(isResponseBackedError(new ApiError("Unauthorized", 401))).toBe(true);
    expect(isResponseBackedError(new ApiError("Server error", 500))).toBe(true);
  });

  it("treats the shared client's status-0 ApiError as transport", async () => {
    expect(isResponseBackedError(await clientTransportError())).toBe(false);
  });

  it("recognizes any error carrying a real HTTP status", () => {
    expect(isResponseBackedError(new StatusBackedError("Forbidden", 403))).toBe(
      true
    );
  });

  it("treats status 0 and bare/plain errors as transport (not response-backed)", () => {
    expect(isResponseBackedError(new StatusBackedError("down", 0))).toBe(false);
    expect(isResponseBackedError(new TypeError("Failed to fetch"))).toBe(false);
    expect(isResponseBackedError(null)).toBe(false);
    expect(isResponseBackedError({ status: "nope" })).toBe(false);
  });
});

describe("queryRetryDelay", () => {
  it("grows exponentially from the base delay", () => {
    expect(queryRetryDelay(0)).toBe(1000);
    expect(queryRetryDelay(1)).toBe(2000);
    expect(queryRetryDelay(2)).toBe(4000);
  });

  it("clamps at the max delay ceiling", () => {
    expect(queryRetryDelay(20)).toBe(QUERY_RETRY_MAX_DELAY_MS);
  });
});

async function clientTransportError(): Promise<ApiError> {
  const client = createApiClient({
    getToken: () => Promise.resolve(null),
    userId: null,
    orgId: null,
    deploymentId: null,
    honorsAbortSignal: true,
    waitForAuthLoaded: () => Promise.resolve(),
    resolveApiOrigin: () => "https://api.test",
    doFetch: () => Promise.reject(new TypeError("Failed to fetch")),
  });
  const error = await client.get("/probe").catch((caught: unknown) => caught);
  if (
    !(error instanceof ApiError) ||
    error.status !== API_NO_RESPONSE_STATUS ||
    error.isTimeout()
  ) {
    throw new Error("Expected the client's status-0 transport ApiError");
  }
  return error;
}
