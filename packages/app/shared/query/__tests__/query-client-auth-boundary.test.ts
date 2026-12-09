import { AuthErrorCode } from "@repo/api/src/types/auth-error";
import { describe, expect, it } from "vitest";
import { ApiError } from "../../api/api-error";
import {
  AuthRejectionReason,
  clearAuthRejection,
  getAuthRejected,
  getAuthRejectionReason,
  OWNS_AUTH_REJECTION_META_KEY,
} from "../auth-rejection-store";
import { makeQueryClient } from "../query-client";

async function runFailingQuery(options: {
  error: unknown;
  meta?: Record<string, unknown>;
}) {
  clearAuthRejection();
  const client = makeQueryClient();
  await client
    .fetchQuery({
      queryKey: ["auth-boundary-test", Math.random()],
      queryFn: () => Promise.reject(options.error),
      retry: false,
      meta: options.meta,
    })
    .catch(() => undefined);
}

describe("makeQueryClient auth-rejection boundary", () => {
  it("latches the re-auth surface on an ApiError 401 from a normal query", async () => {
    await runFailingQuery({ error: new ApiError("Unauthorized", 401) });
    expect(getAuthRejected()).toBe(true);
    clearAuthRejection();
  });

  it("does NOT latch on an ApiError 403 from a normal query", async () => {
    await runFailingQuery({ error: new ApiError("Forbidden", 403) });
    expect(getAuthRejected()).toBe(false);
  });

  it("does NOT latch when the failing query owns its own auth UI (opt-out meta)", async () => {
    await runFailingQuery({
      error: new ApiError("Unauthorized", 401),
      meta: { [OWNS_AUTH_REJECTION_META_KEY]: true },
    });
    expect(getAuthRejected()).toBe(false);
  });

  it("latches on a session-tagged 403 from a normal query", async () => {
    await runFailingQuery({
      error: new ApiError("Forbidden", 403, {
        code: AuthErrorCode.OrgForbidden,
      }),
    });
    expect(getAuthRejected()).toBe(true);
    clearAuthRejection();
  });

  it("latches on a session-tagged 403 EVEN from a query that owns its own auth UI", async () => {
    await runFailingQuery({
      error: new ApiError("Forbidden", 403, {
        code: AuthErrorCode.OrgForbidden,
      }),
      meta: { [OWNS_AUTH_REJECTION_META_KEY]: true },
    });
    expect(getAuthRejected()).toBe(true);
    expect(getAuthRejectionReason()).toBe(AuthRejectionReason.OrgUnconfirmed);
    clearAuthRejection();
  });

  it("does NOT latch on a bare 403 from a query that owns its own auth UI", async () => {
    await runFailingQuery({
      error: new ApiError("Forbidden", 403),
      meta: { [OWNS_AUTH_REJECTION_META_KEY]: true },
    });
    expect(getAuthRejected()).toBe(false);
  });

  it("does NOT latch on a 403 carrying an unrelated code from an opted-out query", async () => {
    await runFailingQuery({
      error: new ApiError("Forbidden", 403, { code: "team_admin_required" }),
      meta: { [OWNS_AUTH_REJECTION_META_KEY]: true },
    });
    expect(getAuthRejected()).toBe(false);
  });

  it("does not latch on a non-auth ApiError even from a normal query", async () => {
    await runFailingQuery({ error: new ApiError("Server error", 500) });
    expect(getAuthRejected()).toBe(false);
  });
});
