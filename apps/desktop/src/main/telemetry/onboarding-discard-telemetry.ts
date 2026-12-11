import type { DesktopOtelRuntime } from "./app-otel-runtime.js";
import type { DesktopOnboardingDiscardEventInput } from "./app-otel-runtime-onboarding-discard.js";

type OnboardingDiscardSink = Pick<
  DesktopOtelRuntime,
  "emitOnboardingDiscardEvent"
>;

export type OnboardingDiscardTelemetry = {
  bindRuntime: (runtime: OnboardingDiscardSink | null) => void;
  report: (input: DesktopOnboardingDiscardEventInput) => void;
};

export function createOnboardingDiscardTelemetry(): OnboardingDiscardTelemetry {
  let runtime: OnboardingDiscardSink | null = null;
  return {
    bindRuntime(next) {
      runtime = next;
    },
    report(input) {
      runtime?.emitOnboardingDiscardEvent(input);
    },
  };
}

export const onboardingDiscardTelemetry = createOnboardingDiscardTelemetry();
