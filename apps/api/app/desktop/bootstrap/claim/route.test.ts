import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  countedEndlessBody,
  maxPullForHandshakeCap,
  streamRequest,
} from "@/__tests__/utils/bounded-body.test-helpers";
import { DESKTOP_HANDSHAKE_REQUEST_MAX_BYTES } from "@/app/desktop/route-helpers";

const mocks = vi.hoisted(() => ({ getAttempt: vi.fn() }));

vi.mock("@/app/desktop/onboarding-attempt/service", () => ({
  desktopOnboardingAttemptsService: { get: mocks.getAttempt },
}));

vi.mock("@/lib/auth/canonical-trusted-origin", () => ({
  canonicalizeTrustedOrigin: (origin: string) => origin,
}));

import { POST } from "./route";

const CLAIM_URL = "https://api.test/desktop/bootstrap/claim";
const GATEWAY_ID = "33333333-3333-4333-8333-333333333333";
const WEB_APP_ORIGIN = "https://app.test";

describe("POST /desktop/bootstrap/claim body cap", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getAttempt.mockResolvedValue(null);
  });

  it("cancels an over-cap body instead of buffering it", async () => {
    const endless = countedEndlessBody();

    const response = await POST(streamRequest(CLAIM_URL, endless.body));

    expect(endless.cancelled()).toBe(true);
    expect(endless.bytesPulled()).toBeLessThanOrEqual(maxPullForHandshakeCap());
    expect(mocks.getAttempt).not.toHaveBeenCalled();
    await expect(response.json()).resolves.toEqual({
      code: "INVALID_BOOTSTRAP_CLAIM_REQUEST",
      retryable: false,
    });
  });

  it("still reads the largest body its own validator accepts", async () => {
    const body = largestSchemaValidClaimBody();
    expect(Buffer.byteLength(body)).toBeLessThan(
      DESKTOP_HANDSHAKE_REQUEST_MAX_BYTES
    );

    const response = await POST(
      new Request(CLAIM_URL, { method: "POST", body })
    );

    expect(mocks.getAttempt).toHaveBeenCalledWith("a".repeat(255));
    await expect(response.json()).resolves.not.toMatchObject({
      code: "INVALID_BOOTSTRAP_CLAIM_REQUEST",
    });
  });
});

function largestSchemaValidClaimBody(): string {
  return JSON.stringify({
    gatewayId: GATEWAY_ID,
    gatewayPublicKey: "k".repeat(16_384),
    onboardingAttemptId: "a".repeat(255),
    webAppOrigin: WEB_APP_ORIGIN,
  });
}
