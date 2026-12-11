import { ONBOARDING_LOCAL_STATE_CHANNEL } from "../../shared/onboarding-local-state-contract.js";
import type { OnboardingLocalStateSource } from "../onboarding/onboarding-local-state-source.js";
import { assertTrustedIpcSender } from "./ipc-trusted-sender.js";

const MAX_ATTEMPT_ID_LENGTH = 200;

type IpcMainLike = {
  handle: (
    channel: typeof ONBOARDING_LOCAL_STATE_CHANNEL,
    listener: (event: unknown, ...args: unknown[]) => unknown
  ) => void;
};

export type OnboardingLocalStateIpcDeps = {
  isTrustedSender: (sender: unknown) => boolean;
  isRendererWindowGone?: () => boolean;
  source: OnboardingLocalStateSource;
};

function readAttemptId(rawPayload: unknown): string | undefined {
  if (!rawPayload || typeof rawPayload !== "object") {
    return undefined;
  }
  const value = (rawPayload as { attemptId?: unknown }).attemptId;
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_ATTEMPT_ID_LENGTH) {
    return undefined;
  }
  return trimmed;
}

export function registerOnboardingLocalStateIpcHandlers(
  ipcMainLike: IpcMainLike,
  deps: OnboardingLocalStateIpcDeps
): void {
  ipcMainLike.handle(ONBOARDING_LOCAL_STATE_CHANNEL, (event, rawPayload) => {
    assertTrustedIpcSender(
      deps.isTrustedSender,
      event,
      deps.isRendererWindowGone
    );
    return deps.source.read(readAttemptId(rawPayload));
  });
}
