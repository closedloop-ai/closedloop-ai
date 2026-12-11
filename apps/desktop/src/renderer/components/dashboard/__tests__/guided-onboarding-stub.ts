import type { OnboardingEventInput } from "@repo/api/src/types/onboarding-events";
import type { GuidedOnboardingSnapshot } from "@repo/api/src/types/onboarding-guided";

type RecordedTransition = {
  event: OnboardingEventInput;
  snapshot: GuidedOnboardingSnapshot;
};

export const guidedOnboardingStub = {
  snapshot: undefined as GuidedOnboardingSnapshot | undefined,
  read: true,
  identityReady: true,
  transitions: [] as RecordedTransition[],
};

export function resetGuidedOnboardingStub(): void {
  guidedOnboardingStub.snapshot = undefined;
  guidedOnboardingStub.read = true;
  guidedOnboardingStub.identityReady = true;
  guidedOnboardingStub.transitions = [];
}

function mutate(input: RecordedTransition): void {
  guidedOnboardingStub.transitions.push(input);
}

const transition = { mutate };

export function guidedOnboardingStubModule() {
  return {
    useGuidedOnboardingSnapshot: (
      _host: unknown,
      options?: { enabled?: boolean }
    ) => {
      const enabled =
        options?.enabled !== false && guidedOnboardingStub.identityReady;
      const settled = enabled && guidedOnboardingStub.read;
      return {
        data: settled ? guidedOnboardingStub.snapshot : undefined,
        isLoading: enabled && !guidedOnboardingStub.read,
        isPending: !settled,
      };
    },
    useGuidedOnboardingTransition: () => transition,
  };
}
