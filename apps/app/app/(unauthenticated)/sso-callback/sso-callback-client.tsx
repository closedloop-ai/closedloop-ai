"use client";

import type { DesktopSignInProvider } from "@repo/api/src/types/desktop-authorize-url";
import { AuthTransitionPanel } from "@repo/app/onboarding/components/auth-transition-panel";
import { DEFAULT_API_TIMEOUT_MS } from "@repo/app/shared/api/api-timeout";
import { AuthenticateWithRedirectCallback } from "@repo/auth/client";
import { ClerkCaptchaMount } from "@repo/auth/components/clerk-captcha-mount";
import { Button } from "@repo/design-system/components/ui/button";
import { Link } from "@repo/navigation/link";
import { useEffect, useState } from "react";
import {
  AuthTransitionLeg,
  HANDSHAKE_FAILURE_TITLE,
  HANDSHAKE_WAITING_TITLE,
  REQUEST_UNANSWERED_DESCRIPTION,
  STILL_WAITING_DESCRIPTION,
} from "@/lib/auth-transition-copy";
import {
  AUTH_TRANSITION_TIMEOUT_MS,
  DESKTOP_SIGN_IN_PROVIDER_LABEL,
} from "@/lib/github-connect-redirect";

export type SsoCallbackClientProps = {
  readonly startCallback?: boolean;
  readonly fallbackRedirectUrl: string;
  readonly fallbackSignInHref: string;
  readonly provider: DesktopSignInProvider;
  readonly signUpRedirectUrl?: string;
};

const SCREEN_LEG = AuthTransitionLeg.Handshake;

const HandshakePhase = {
  InFlight: "in_flight",
  Stalled: "stalled",
  Unanswered: "unanswered",
} as const;
type HandshakePhase = (typeof HandshakePhase)[keyof typeof HandshakePhase];

export function SsoCallbackClient({
  startCallback = true,
  fallbackRedirectUrl,
  fallbackSignInHref,
  provider,
  signUpRedirectUrl,
}: SsoCallbackClientProps) {
  const [phase, setPhase] = useState<HandshakePhase>(HandshakePhase.InFlight);
  const label = DESKTOP_SIGN_IN_PROVIDER_LABEL[provider];

  useEffect(() => {
    const timeoutId = setTimeout(() => {
      setPhase((previous) =>
        previous === HandshakePhase.InFlight ? HandshakePhase.Stalled : previous
      );
    }, AUTH_TRANSITION_TIMEOUT_MS);
    return () => clearTimeout(timeoutId);
  }, []);

  useEffect(() => {
    const timeoutId = setTimeout(
      () => setPhase(HandshakePhase.Unanswered),
      DEFAULT_API_TIMEOUT_MS
    );
    return () => clearTimeout(timeoutId);
  }, []);

  const recoveryAction = (variant: "default" | "outline") => (
    <Button asChild className="w-full" variant={variant}>
      <Link href={fallbackSignInHref}>Continue to sign in</Link>
    </Button>
  );

  return (
    <>
      {startCallback ? (
        <AuthenticateWithRedirectCallback
          signInFallbackRedirectUrl={fallbackRedirectUrl}
          signUpFallbackRedirectUrl={fallbackRedirectUrl}
          signUpForceRedirectUrl={signUpRedirectUrl}
        />
      ) : null}
      <ClerkCaptchaMount />
      {phase === HandshakePhase.Unanswered ? (
        <AuthTransitionPanel
          action={recoveryAction("default")}
          description={REQUEST_UNANSWERED_DESCRIPTION[SCREEN_LEG](label)}
          provider={provider}
          title={HANDSHAKE_FAILURE_TITLE}
        />
      ) : (
        <AuthTransitionPanel
          action={
            phase === HandshakePhase.Stalled
              ? recoveryAction("outline")
              : undefined
          }
          busy
          description={
            phase === HandshakePhase.Stalled
              ? STILL_WAITING_DESCRIPTION[SCREEN_LEG](label)
              : undefined
          }
          provider={provider}
          title={HANDSHAKE_WAITING_TITLE}
        />
      )}
    </>
  );
}
