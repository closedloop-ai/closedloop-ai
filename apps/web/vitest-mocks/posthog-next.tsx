import type { ReactNode } from "react";

export function PostHogProvider({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

export function PostHogPageView() {
  return null;
}

export function usePostHog() {
  return {
    identify: () => {},
    capture: () => undefined,
    reset: () => {},
    startSessionRecording: () => {},
    stopSessionRecording: () => {},
    set_config: () => {},
  };
}

export function useFeatureFlag(flag: string) {
  return { key: flag, enabled: false, variant: undefined, payload: undefined };
}
