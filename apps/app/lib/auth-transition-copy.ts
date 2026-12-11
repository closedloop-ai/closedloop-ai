export const AuthTransitionLeg = {
  ProviderHandoff: "provider_handoff",
  Handshake: "handshake",
} as const;
export type AuthTransitionLeg =
  (typeof AuthTransitionLeg)[keyof typeof AuthTransitionLeg];

export const STILL_WAITING_DESCRIPTION: Record<
  AuthTransitionLeg,
  (providerLabel: string) => string
> = {
  [AuthTransitionLeg.ProviderHandoff]: (providerLabel) =>
    `This is taking longer than usual. We're still waiting for ${providerLabel} to open.`,
  [AuthTransitionLeg.Handshake]: (providerLabel) =>
    `This is taking longer than usual. You're back from ${providerLabel}, and we're still finishing sign-in.`,
};

export const REQUEST_UNANSWERED_DESCRIPTION: Record<
  AuthTransitionLeg,
  (providerLabel: string) => string
> = {
  [AuthTransitionLeg.ProviderHandoff]: (providerLabel) =>
    `We stopped waiting for ${providerLabel} to open. ${desktopStillWaitingSentence(providerLabel)}`,
  [AuthTransitionLeg.Handshake]: (providerLabel) =>
    `You're back from ${providerLabel}, but we stopped waiting for sign-in to finish. ${desktopStillWaitingSentence(providerLabel)}`,
};

export const HANDOFF_NEVER_STARTED_DESCRIPTION = (
  providerLabel: string
): string =>
  `This page didn't finish loading. ${desktopStillWaitingSentence(providerLabel)}`;

export const HANDOFF_REFUSED_DESCRIPTION = (providerLabel: string): string =>
  desktopStillWaitingSentence(providerLabel);

export function handoffWaitingTitle(providerLabel: string): string {
  return `Taking you to ${providerLabel}`;
}

export function handoffFailureTitle(providerLabel: string): string {
  return `We couldn't open ${providerLabel}`;
}

export const HANDSHAKE_WAITING_TITLE = "Finishing sign-in";

export const HANDSHAKE_FAILURE_TITLE = "We couldn't finish signing you in";

function desktopStillWaitingSentence(providerLabel: string): string {
  return `Your desktop app is still waiting. Sign in and pick ${providerLabel} to finish connecting.`;
}
