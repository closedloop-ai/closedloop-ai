import {
  AuthErrorCode,
  ORG_UNVERIFIABLE_MESSAGE,
} from "@repo/api/src/types/auth-error";
import { afterEach, describe, expect, it } from "vitest";
import { ApiError } from "../../api/api-error";
import {
  AuthRejectionReason,
  clearAuthRejection,
  getAuthRejected,
  getAuthRejectionReason,
  isIdentityProbeAuthRejection,
  OWNS_AUTH_REJECTION_META_KEY,
  publishAuthRejectionForQuery,
  publishAuthRejectionIfAuthError,
  queryOwnsAuthRejection,
  subscribeAuthRejection,
} from "../auth-rejection-store";

class GatewayError extends Error {
  readonly status: number;
  constructor(status: number) {
    super("gateway");
    this.status = status;
  }
}

describe("auth-rejection-store", () => {
  afterEach(() => {
    clearAuthRejection();
  });

  it("latches and notifies on an ApiError 401", () => {
    let notified = 0;
    const unsubscribe = subscribeAuthRejection(() => {
      notified += 1;
    });
    expect(getAuthRejected()).toBe(false);

    publishAuthRejectionIfAuthError(new ApiError("Unauthorized", 401));
    expect(getAuthRejected()).toBe(true);
    expect(notified).toBe(1);

    publishAuthRejectionIfAuthError(new ApiError("Unauthorized", 401));
    expect(notified).toBe(1);

    unsubscribe();
  });

  it("does NOT latch on an ApiError 403 (forbidden resource, not a dead session)", () => {
    let notified = 0;
    const unsubscribe = subscribeAuthRejection(() => {
      notified += 1;
    });

    publishAuthRejectionIfAuthError(new ApiError("Forbidden", 403));

    expect(getAuthRejected()).toBe(false);
    expect(notified).toBe(0);

    unsubscribe();
  });

  it("latches on a 403 the server tagged as a session-level auth failure", () => {
    publishAuthRejectionIfAuthError(
      new ApiError("Forbidden", 403, { code: AuthErrorCode.OrgForbidden })
    );
    expect(getAuthRejected()).toBe(true);
  });

  it("latches an unverifiable-org outage under its OWN reason, not the session one", () => {
    publishAuthRejectionIfAuthError(
      new ApiError(ORG_UNVERIFIABLE_MESSAGE, 503, {
        code: AuthErrorCode.OrgUnverifiable,
      })
    );
    expect(getAuthRejected()).toBe(true);
    expect(getAuthRejectionReason()).toBe(AuthRejectionReason.OrgUnverifiable);
    expect(getAuthRejectionReason()).not.toBe(
      AuthRejectionReason.SessionExpired
    );
  });

  it("ignores a bare 503 that carries no auth code", () => {
    publishAuthRejectionIfAuthError(new ApiError("Unavailable", 503));
    expect(getAuthRejected()).toBe(false);
  });

  it("ignores a 403 carrying an unrelated error code", () => {
    publishAuthRejectionIfAuthError(
      new ApiError("Forbidden", 403, { code: "some_other_code" })
    );
    expect(getAuthRejected()).toBe(false);
  });

  it("ignores a non-ApiError 401 (gateway not-connected, not a session failure)", () => {
    publishAuthRejectionIfAuthError(new GatewayError(401));
    expect(getAuthRejected()).toBe(false);
  });

  it("ignores non-auth ApiError statuses", () => {
    publishAuthRejectionIfAuthError(new ApiError("Not found", 404));
    publishAuthRejectionIfAuthError(new ApiError("Server error", 500));
    expect(getAuthRejected()).toBe(false);
  });

  it("clears the latch and notifies subscribers", () => {
    let notified = 0;
    const unsubscribe = subscribeAuthRejection(() => {
      notified += 1;
    });
    publishAuthRejectionIfAuthError(new ApiError("Unauthorized", 401));
    expect(notified).toBe(1);

    clearAuthRejection();
    expect(getAuthRejected()).toBe(false);
    expect(notified).toBe(2);

    clearAuthRejection();
    expect(notified).toBe(2);

    unsubscribe();
  });
});

describe("auth-rejection reason", () => {
  afterEach(() => {
    clearAuthRejection();
  });

  it("reports no reason until something latches", () => {
    expect(getAuthRejectionReason()).toBeNull();
  });

  it("reports a 401 as an expired session", () => {
    publishAuthRejectionIfAuthError(new ApiError("Unauthorized", 401));
    expect(getAuthRejectionReason()).toBe(AuthRejectionReason.SessionExpired);
  });

  it("reports a session-tagged 403 as an unconfirmed organization", () => {
    publishAuthRejectionIfAuthError(
      new ApiError("Forbidden", 403, { code: AuthErrorCode.OrgForbidden })
    );
    expect(getAuthRejectionReason()).toBe(AuthRejectionReason.OrgUnconfirmed);
  });

  it("clears the reason along with the latch", () => {
    publishAuthRejectionIfAuthError(new ApiError("Unauthorized", 401));
    clearAuthRejection();
    expect(getAuthRejectionReason()).toBeNull();
  });
});

describe("publishAuthRejectionForQuery", () => {
  afterEach(() => {
    clearAuthRejection();
  });

  const optedOut = { [OWNS_AUTH_REJECTION_META_KEY]: true };

  it("honors the opt-out for a per-resource 401", () => {
    publishAuthRejectionForQuery(new ApiError("Unauthorized", 401), optedOut);
    expect(getAuthRejected()).toBe(false);
  });

  it("honors the opt-out for a bare 403", () => {
    publishAuthRejectionForQuery(new ApiError("Forbidden", 403), optedOut);
    expect(getAuthRejected()).toBe(false);
  });

  it("overrides the opt-out for a server-tagged session 403", () => {
    publishAuthRejectionForQuery(
      new ApiError("Forbidden", 403, { code: AuthErrorCode.OrgForbidden }),
      optedOut
    );
    expect(getAuthRejected()).toBe(true);
    expect(getAuthRejectionReason()).toBe(AuthRejectionReason.OrgUnconfirmed);
  });

  it("publishes normally when the query did not opt out", () => {
    publishAuthRejectionForQuery(new ApiError("Unauthorized", 401), undefined);
    expect(getAuthRejected()).toBe(true);
  });
});

describe("isIdentityProbeAuthRejection", () => {
  it("accepts 401 and 403 alike, coded or not", () => {
    expect(
      isIdentityProbeAuthRejection(new ApiError("Unauthorized", 401))
    ).toBe(true);
    expect(isIdentityProbeAuthRejection(new ApiError("Forbidden", 403))).toBe(
      true
    );
    expect(
      isIdentityProbeAuthRejection(
        new ApiError("Forbidden", 403, { code: AuthErrorCode.OrgForbidden })
      )
    ).toBe(true);
  });

  it("rejects non-auth statuses and non-ApiError transports", () => {
    expect(isIdentityProbeAuthRejection(new ApiError("Server", 500))).toBe(
      false
    );
    expect(isIdentityProbeAuthRejection(new GatewayError(401))).toBe(false);
  });
});

describe("queryOwnsAuthRejection", () => {
  it("is true only when meta opts out via the canonical key", () => {
    expect(
      queryOwnsAuthRejection({ [OWNS_AUTH_REJECTION_META_KEY]: true })
    ).toBe(true);
  });

  it("is false for undefined, empty, or non-true meta", () => {
    expect(queryOwnsAuthRejection(undefined)).toBe(false);
    expect(queryOwnsAuthRejection({})).toBe(false);
    expect(
      queryOwnsAuthRejection({ [OWNS_AUTH_REJECTION_META_KEY]: false })
    ).toBe(false);
    expect(
      queryOwnsAuthRejection({ [OWNS_AUTH_REJECTION_META_KEY]: 1 as unknown })
    ).toBe(false);
    expect(queryOwnsAuthRejection({ suppressDefaultErrorToast: true })).toBe(
      false
    );
  });
});
