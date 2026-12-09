import { log } from "@repo/observability/log";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CRON_SECRET_REJECTED_EVENT,
  CRON_TEST_LOG_TAG,
  CRON_TEST_OTHER_LOG_TAG,
  CRON_TEST_SECRET,
  makeCronRequest,
} from "@/__tests__/support/auth/cron-secret.test-fixtures";
import {
  CRON_INVOCATION_ACCEPTED_WINDOW_MS,
  cronInvocationAcceptedThrottle,
} from "@/lib/observability/cron-invocation-accepted-throttle";
import { cronSecretRejectionThrottle } from "@/lib/observability/cron-secret-rejection-throttle";
import { scheduleLogFlush } from "@/lib/route-utils";

vi.mock("@repo/observability/log", async () => {
  const { createLogMockModule } = await import(
    "@/__tests__/fixtures/mock-modules"
  );
  return createLogMockModule();
});

vi.mock("@/lib/route-utils", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/route-utils")>();
  return {
    ...actual,
    scheduleLogFlush: vi.fn(),
  };
});

import {
  CRON_INVOCATION_ACCEPTED_EVENT,
  validateCronSecret,
} from "../cron-secret";

const LOG_TAG = CRON_TEST_LOG_TAG;
const SECRET = CRON_TEST_SECRET;
const ACCEPTED_EVENT = CRON_INVOCATION_ACCEPTED_EVENT;
const REJECTED_EVENT = CRON_SECRET_REJECTED_EVENT;
const makeRequest = makeCronRequest;

describe("cron acceptance monitor contract", () => {
  it("pins the event name the cross-repo Datadog monitor keys on", () => {
    expect(CRON_INVOCATION_ACCEPTED_EVENT).toBe("cron_invocation_accepted");
  });
});

describe("validateCronSecret acceptance observability", () => {
  const originalCronSecret = process.env.CRON_SECRET;

  beforeEach(() => {
    vi.clearAllMocks();
    cronSecretRejectionThrottle.clear();
    cronInvocationAcceptedThrottle.clear();
    process.env.CRON_SECRET = SECRET;
  });

  afterEach(() => {
    if (originalCronSecret === undefined) {
      Reflect.deleteProperty(process.env, "CRON_SECRET");
    } else {
      process.env.CRON_SECRET = originalCronSecret;
    }
  });

  it("emits the monitored acceptance event when the secret matches", () => {
    const response = validateCronSecret(
      makeRequest(`Bearer ${SECRET}`),
      LOG_TAG
    );

    expect(response).toBeNull();
    expect(log.info).toHaveBeenCalledWith(ACCEPTED_EVENT, {
      event: ACCEPTED_EVENT,
      route: LOG_TAG,
      suppressedSincePreviousEmission: 0,
    });
  });

  it("emits the rejection and NOT the acceptance when the secret does not match", () => {
    const response = validateCronSecret(
      makeRequest(`Bearer ${"X".repeat(SECRET.length)}`),
      LOG_TAG
    );

    expect(response?.status).toBe(401);
    expect(log.warn).toHaveBeenCalledWith(
      REJECTED_EVENT,
      expect.objectContaining({ event: REJECTED_EVENT, route: LOG_TAG })
    );
    expect(log.info).not.toHaveBeenCalled();
  });

  it("emits nothing on the misconfiguration branch, which never authorized anything", () => {
    Reflect.deleteProperty(process.env, "CRON_SECRET");

    const response = validateCronSecret(
      makeRequest(`Bearer ${SECRET}`),
      LOG_TAG
    );

    expect(response?.status).toBe(500);
    expect(log.info).not.toHaveBeenCalled();
  });

  it("flushes the acceptance record so it survives the frozen function", () => {
    validateCronSecret(makeRequest(`Bearer ${SECRET}`), LOG_TAG);

    expect(scheduleLogFlush).toHaveBeenCalledTimes(1);
  });

  it("never puts the presented or expected credential in the emitted payload", () => {
    validateCronSecret(makeRequest(`Bearer ${SECRET}`), LOG_TAG);

    expect(log.info).toHaveBeenCalledTimes(1);
    const emitted = JSON.stringify(vi.mocked(log.info).mock.calls);
    expect(emitted.includes(SECRET)).toBe(false);
    expect(emitted.includes(`Bearer ${SECRET}`)).toBe(false);
  });
});

describe("validateCronSecret acceptance emission is bounded", () => {
  const originalCronSecret = process.env.CRON_SECRET;
  const BURST = 50;
  const OTHER_LOG_TAG = CRON_TEST_OTHER_LOG_TAG;

  beforeEach(() => {
    vi.clearAllMocks();
    cronSecretRejectionThrottle.clear();
    cronInvocationAcceptedThrottle.clear();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
    process.env.CRON_SECRET = SECRET;
  });

  afterEach(() => {
    vi.useRealTimers();
    cronInvocationAcceptedThrottle.clear();
    cronSecretRejectionThrottle.clear();
    if (originalCronSecret === undefined) {
      Reflect.deleteProperty(process.env, "CRON_SECRET");
    } else {
      process.env.CRON_SECRET = originalCronSecret;
    }
  });

  it("caps emission at one record per route per window no matter how many invocations arrive", () => {
    for (let i = 0; i < BURST; i += 1) {
      const response = validateCronSecret(
        makeRequest(`Bearer ${SECRET}`),
        LOG_TAG
      );
      expect(response).toBeNull();
    }

    expect(log.info).toHaveBeenCalledTimes(1);
  });

  it("caps the flush too, since the intake round trip is the expensive half", () => {
    for (let i = 0; i < BURST; i += 1) {
      validateCronSecret(makeRequest(`Bearer ${SECRET}`), LOG_TAG);
    }

    expect(scheduleLogFlush).toHaveBeenCalledTimes(1);
  });

  it("keeps the keyspace closed: repeated invocations add no key beyond the route", () => {
    for (let i = 0; i < BURST; i += 1) {
      validateCronSecret(makeRequest(`Bearer ${SECRET}`), LOG_TAG);
    }

    expect(cronInvocationAcceptedThrottle.size).toBe(1);
  });

  it("re-emits in the next window, so a live route never looks silent", () => {
    validateCronSecret(makeRequest(`Bearer ${SECRET}`), LOG_TAG);
    vi.setSystemTime(Date.now() + CRON_INVOCATION_ACCEPTED_WINDOW_MS);
    validateCronSecret(makeRequest(`Bearer ${SECRET}`), LOG_TAG);

    expect(log.info).toHaveBeenCalledTimes(2);
  });

  it("reports what it folded on the next window's emission", () => {
    for (let i = 0; i < BURST; i += 1) {
      validateCronSecret(makeRequest(`Bearer ${SECRET}`), LOG_TAG);
    }
    vi.setSystemTime(Date.now() + CRON_INVOCATION_ACCEPTED_WINDOW_MS);
    validateCronSecret(makeRequest(`Bearer ${SECRET}`), LOG_TAG);

    expect(log.info).toHaveBeenLastCalledWith(ACCEPTED_EVENT, {
      event: ACCEPTED_EVENT,
      route: LOG_TAG,
      suppressedSincePreviousEmission: BURST - 1,
    });
  });

  it("does not let one route's invocations spend another route's budget", () => {
    for (let i = 0; i < BURST; i += 1) {
      validateCronSecret(makeRequest(`Bearer ${SECRET}`), LOG_TAG);
    }

    validateCronSecret(makeRequest(`Bearer ${SECRET}`), OTHER_LOG_TAG);

    expect(log.info).toHaveBeenCalledTimes(2);
    expect(log.info).toHaveBeenLastCalledWith(ACCEPTED_EVENT, {
      event: ACCEPTED_EVENT,
      route: OTHER_LOG_TAG,
      suppressedSincePreviousEmission: 0,
    });
  });

  it("does not let a spent acceptance budget silence a rejection on the same route", () => {
    for (let i = 0; i < BURST; i += 1) {
      validateCronSecret(makeRequest(`Bearer ${SECRET}`), LOG_TAG);
    }

    const response = validateCronSecret(makeRequest("Bearer stale"), LOG_TAG);

    expect(response?.status).toBe(401);
    expect(log.warn).toHaveBeenCalledWith(REJECTED_EVENT, {
      event: REJECTED_EVENT,
      route: LOG_TAG,
      authorizationHeaderPresent: true,
      suppressedSincePreviousEmission: 0,
    });
  });
});
