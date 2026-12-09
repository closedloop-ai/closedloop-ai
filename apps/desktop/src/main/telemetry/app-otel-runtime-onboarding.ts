import {
  type AppTelemetry,
  AppTelemetrySchema,
  type OnboardingConsentLevel,
  OnboardingEvent,
  type OnboardingStep,
} from "@closedloop-ai/telemetry-contract/app";
import { TelemetryAttribute } from "@closedloop-ai/telemetry-contract/attributes";

export const ONBOARDING_EVENT_NAME = "onboarding.lifecycle";
export const ONBOARDING_LOGGER_NAME = "closedloop-desktop-onboarding";

export type DesktopOnboardingEventInput = {
  step: OnboardingStep;
  event: OnboardingEvent;
  consentLevel?: OnboardingConsentLevel;
};

export type DesktopOnboardingRecord = {
  name: string;
  attributes: AppTelemetry;
};

export function buildOnboardingRecord(
  input: DesktopOnboardingEventInput
): DesktopOnboardingRecord {
  const consentAttributes =
    input.event === OnboardingEvent.ConsentRecorded && input.consentLevel
      ? { [TelemetryAttribute.OnboardingConsentLevel]: input.consentLevel }
      : {};
  return {
    name: ONBOARDING_EVENT_NAME,
    attributes: AppTelemetrySchema.parse({
      [TelemetryAttribute.OnboardingStep]: input.step,
      [TelemetryAttribute.OnboardingEvent]: input.event,
      ...consentAttributes,
    }),
  };
}
