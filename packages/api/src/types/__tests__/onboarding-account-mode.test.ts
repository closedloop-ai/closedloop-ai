import { describe, expect, it } from "vitest";
import {
  OnboardingAccountMode,
  OnboardingAccountOutcome,
  onboardingAccountModesForOutcome,
} from "../onboarding-analytics";

describe("onboardingAccountModesForOutcome", () => {
  it("reports a created account that returned authenticated as both facts", () => {
    expect(
      onboardingAccountModesForOutcome(OnboardingAccountOutcome.CreatedSignedIn)
    ).toEqual([OnboardingAccountMode.Created, OnboardingAccountMode.SignedIn]);
  });

  it("reports a created account with no surviving session as created + logged_out", () => {
    expect(
      onboardingAccountModesForOutcome(
        OnboardingAccountOutcome.CreatedLoggedOut
      )
    ).toEqual([OnboardingAccountMode.Created, OnboardingAccountMode.LoggedOut]);
  });

  it("reports an authenticated return with no creation observed as signed_in alone", () => {
    expect(
      onboardingAccountModesForOutcome(OnboardingAccountOutcome.SignedIn)
    ).toEqual([OnboardingAccountMode.SignedIn]);
  });

  it("reports a confirmed unauthenticated state as logged_out alone", () => {
    expect(
      onboardingAccountModesForOutcome(OnboardingAccountOutcome.LoggedOut)
    ).toEqual([OnboardingAccountMode.LoggedOut]);
  });

  it("folds an ABSENT outcome — the additive field an older gateway never sends — to unknown", () => {
    expect(onboardingAccountModesForOutcome(undefined)).toEqual([
      OnboardingAccountMode.Unknown,
    ]);
    expect(onboardingAccountModesForOutcome(null)).toEqual([
      OnboardingAccountMode.Unknown,
    ]);
  });

  it("folds an UNRECOGNIZED runtime outcome to unknown, not to an omission", () => {
    const fromNewerProducer = "created_pending_verification" as never;

    expect(onboardingAccountModesForOutcome(fromNewerProducer)).toEqual([
      OnboardingAccountMode.Unknown,
    ]);
    expect(onboardingAccountModesForOutcome("" as never)).toEqual([
      OnboardingAccountMode.Unknown,
    ]);
  });

  it("never combines unknown with a known value", () => {
    expect(
      onboardingAccountModesForOutcome(OnboardingAccountOutcome.Unknown)
    ).toEqual([OnboardingAccountMode.Unknown]);
  });

  it("emits a non-empty, deduplicated set for every outcome, signed_in and logged_out never together", () => {
    for (const outcome of Object.values(OnboardingAccountOutcome)) {
      const modes = onboardingAccountModesForOutcome(outcome);
      expect(modes.length).toBeGreaterThan(0);
      expect(new Set(modes).size).toBe(modes.length);
      expect(
        modes.includes(OnboardingAccountMode.SignedIn) &&
          modes.includes(OnboardingAccountMode.LoggedOut)
      ).toBe(false);
      if (modes.includes(OnboardingAccountMode.Unknown)) {
        expect(modes).toEqual([OnboardingAccountMode.Unknown]);
      }
    }
  });

  it("orders created before the session fact", () => {
    for (const outcome of Object.values(OnboardingAccountOutcome)) {
      const modes = onboardingAccountModesForOutcome(outcome);
      const createdAt = modes.indexOf(OnboardingAccountMode.Created);
      if (createdAt !== -1) {
        expect(createdAt).toBe(0);
        expect(modes.length).toBe(2);
      }
    }
  });
});
