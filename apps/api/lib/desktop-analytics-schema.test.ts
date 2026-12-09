import { DesktopAnalyticsEventName } from "@repo/api/src/types/desktop-analytics";
import {
  OnboardingAccountMode,
  OnboardingAnalyticsEvent,
  OnboardingAnalyticsProperty,
  OnboardingFailureReason,
} from "@repo/api/src/types/onboarding-analytics";
import { Surface } from "@repo/api/src/types/surface-analytics";
import { describe, expect, it } from "vitest";
import {
  FORBIDDEN_IDENTITY_PROPERTY_KEY_VALUES,
  parseDesktopAnalyticsPayload,
} from "./desktop-analytics-schema";

const VALID_EVENT = DesktopAnalyticsEventName.CommandCompleted;
const OCCURRED_AT = "2026-07-14T10:00:00.000Z";

describe("parseDesktopAnalyticsPayload — FR11 identity attribution guard", () => {
  it.each(FORBIDDEN_IDENTITY_PROPERTY_KEY_VALUES)(
    "silently drops payload-supplied %s instead of trusting it",
    (identityKey) => {
      const result = parseDesktopAnalyticsPayload({
        event: VALID_EVENT,
        occurredAt: OCCURRED_AT,
        properties: {
          [identityKey]: "org-attacker-controlled",
          outcome: "success",
        },
      });

      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.payload.properties).not.toHaveProperty(identityKey);
        expect(result.payload.properties).toEqual({ outcome: "success" });
      }
    }
  );

  it("rejects an unknown NON-identity property (no silent passthrough)", () => {
    const result = parseDesktopAnalyticsPayload({
      event: VALID_EVENT,
      occurredAt: OCCURRED_AT,
      properties: { not_a_real_property: "x" },
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("property_not_allowed");
    }
  });

  it("accepts a clean payload and preserves allowed properties", () => {
    const result = parseDesktopAnalyticsPayload({
      event: VALID_EVENT,
      occurredAt: OCCURRED_AT,
      properties: { outcome: "success", duration_ms: 42 },
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.payload.properties).toEqual({
        outcome: "success",
        duration_ms: 42,
      });
    }
  });
});

it.each([
  [OnboardingAccountMode.Created, OnboardingAccountMode.LoggedOut],
  [OnboardingAccountMode.CreationUnconfirmed],
  [OnboardingAccountMode.CreationUnattempted],
  [OnboardingAccountMode.Unknown],
])("accepts new failed-account payload: %s", (...accountMode) => {
  const properties = {
    [OnboardingAnalyticsProperty.Surface]: Surface.Desktop,
    [OnboardingAnalyticsProperty.Step]: "account",
    [OnboardingAnalyticsProperty.AccountMode]: accountMode,
    [OnboardingAnalyticsProperty.FailureReason]:
      OnboardingFailureReason.Cancelled,
  };
  const result = parseDesktopAnalyticsPayload({
    event: OnboardingAnalyticsEvent.StepFailed,
    occurredAt: OCCURRED_AT,
    properties,
  });
  expect(result.ok).toBe(true);
  if (result.ok) {
    expect(result.payload.properties).toEqual(properties);
  }
});
it("continues accepting old completed events without the new fields", () => {
  expect(
    parseDesktopAnalyticsPayload({
      event: OnboardingAnalyticsEvent.StepCompleted,
      occurredAt: OCCURRED_AT,
      properties: {
        [OnboardingAnalyticsProperty.Surface]: Surface.Desktop,
        [OnboardingAnalyticsProperty.Step]: "account",
        [OnboardingAnalyticsProperty.AccountMode]: [
          OnboardingAccountMode.SignedIn,
        ],
      },
    }).ok
  ).toBe(true);
});
