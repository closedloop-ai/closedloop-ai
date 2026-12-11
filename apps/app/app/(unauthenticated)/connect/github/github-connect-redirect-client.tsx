"use client";

import {
  DESKTOP_AUTHORIZE_QUERY_PARAMS,
  type DesktopSignInProvider,
} from "@repo/api/src/types/desktop-authorize-url";
import { AuthTransitionPanel } from "@repo/app/onboarding/components/auth-transition-panel";
import { DEFAULT_API_TIMEOUT_MS } from "@repo/app/shared/api/api-timeout";
import { useApiClient } from "@repo/app/shared/api/use-api-client";
import { CLERK_OAUTH_STRATEGY } from "@repo/app/shared/lib/clerk-oauth-strategy";
import { useClerk, useSignIn } from "@repo/auth/client";
import { Button } from "@repo/design-system/components/ui/button";
import { Link } from "@repo/navigation/link";
import { type MouseEvent, useEffect, useRef, useState } from "react";
import {
  AuthTransitionLeg,
  HANDOFF_NEVER_STARTED_DESCRIPTION,
  HANDOFF_REFUSED_DESCRIPTION,
  handoffFailureTitle,
  handoffWaitingTitle,
  REQUEST_UNANSWERED_DESCRIPTION,
  STILL_WAITING_DESCRIPTION,
} from "@/lib/auth-transition-copy";
import {
  AUTH_TRANSITION_TIMEOUT_MS,
  DESKTOP_SIGN_IN_PROVIDER_LABEL,
  GITHUB_CONNECT_REDIRECT_PARAM,
} from "@/lib/github-connect-redirect";
import { reportClientFailure } from "./report-client-failure";
import { classifySsoRefusal } from "./sso-refusal-classification";

const SSO_CALLBACK_PATH = "/sso-callback";

function buildSsoCallbackPath(
  provider: DesktopSignInProvider,
  redirectUrlComplete: string
): string {
  const params = new URLSearchParams({
    [DESKTOP_AUTHORIZE_QUERY_PARAMS.provider]: provider,
    [GITHUB_CONNECT_REDIRECT_PARAM]: redirectUrlComplete,
  });
  return `${SSO_CALLBACK_PATH}?${params.toString()}`;
}

const SCREEN_LEG = AuthTransitionLeg.ProviderHandoff;

const RedirectPhase = {
  Preflight: "preflight",
  InFlight: "in_flight",
  Stalled: "stalled",
  Failed: "failed",
} as const;

const RedirectFailure = {
  NeverStarted: "never_started",
  Refused: "refused",
  Unanswered: "unanswered",
} as const;
type RedirectFailure = (typeof RedirectFailure)[keyof typeof RedirectFailure];

type RedirectFlow =
  | { readonly phase: typeof RedirectPhase.Preflight }
  | {
      readonly phase: typeof RedirectPhase.InFlight;
      readonly leg: AuthTransitionLeg;
    }
  | {
      readonly phase: typeof RedirectPhase.Stalled;
      readonly leg: AuthTransitionLeg;
    }
  | {
      readonly phase: typeof RedirectPhase.Failed;
      readonly failure: RedirectFailure;
    };

const PREFLIGHT_FLOW: RedirectFlow = { phase: RedirectPhase.Preflight };
const IN_FLIGHT_FLOW: RedirectFlow = {
  phase: RedirectPhase.InFlight,
  leg: SCREEN_LEG,
};
const STALLED_FLOW: RedirectFlow = {
  phase: RedirectPhase.Stalled,
  leg: SCREEN_LEG,
};
const NEVER_STARTED_FLOW: RedirectFlow = {
  phase: RedirectPhase.Failed,
  failure: RedirectFailure.NeverStarted,
};
const REFUSED_FLOW: RedirectFlow = {
  phase: RedirectPhase.Failed,
  failure: RedirectFailure.Refused,
};
const UNANSWERED_FLOW: RedirectFlow = {
  phase: RedirectPhase.Failed,
  failure: RedirectFailure.Unanswered,
};

const FAILURE_DESCRIPTION: Record<
  RedirectFailure,
  (providerLabel: string) => string
> = {
  [RedirectFailure.NeverStarted]: HANDOFF_NEVER_STARTED_DESCRIPTION,
  [RedirectFailure.Refused]: HANDOFF_REFUSED_DESCRIPTION,
  [RedirectFailure.Unanswered]: REQUEST_UNANSWERED_DESCRIPTION[SCREEN_LEG],
};

type GitHubConnectRedirectClientProps = {
  readonly redirectUrlComplete: string;
  readonly fallbackSignInHref: string;
  readonly provider: DesktopSignInProvider;
};

export function GitHubConnectRedirectClient({
  redirectUrlComplete,
  fallbackSignInHref,
  provider,
}: GitHubConnectRedirectClientProps) {
  const { signIn } = useSignIn();
  const { loaded } = useClerk();
  const apiClient = useApiClient();
  const [flow, setFlow] = useState<RedirectFlow>(PREFLIGHT_FLOW);
  const startedRef = useRef(false);
  const attemptRef = useRef(0);

  useEffect(() => {
    const timeoutId = setTimeout(() => {
      setFlow((previous) => {
        if (previous.phase === RedirectPhase.Preflight) {
          return NEVER_STARTED_FLOW;
        }
        if (previous.phase === RedirectPhase.InFlight) {
          return STALLED_FLOW;
        }
        return previous;
      });
    }, AUTH_TRANSITION_TIMEOUT_MS);
    return () => clearTimeout(timeoutId);
  }, []);

  const pendingLeg =
    flow.phase === RedirectPhase.InFlight ||
    flow.phase === RedirectPhase.Stalled
      ? flow.leg
      : null;
  useEffect(() => {
    if (!pendingLeg) {
      return;
    }
    const timeoutId = setTimeout(() => {
      attemptRef.current += 1;
      setFlow(UNANSWERED_FLOW);
    }, DEFAULT_API_TIMEOUT_MS);
    return () => clearTimeout(timeoutId);
  }, [pendingLeg]);

  useEffect(() => {
    if (
      !(loaded && signIn) ||
      startedRef.current ||
      flow.phase !== RedirectPhase.Preflight
    ) {
      return;
    }
    startedRef.current = true;
    setFlow(IN_FLIGHT_FLOW);
    const attempt = attemptRef.current;

    const fail = (error: unknown) => {
      if (attemptRef.current !== attempt) {
        return;
      }
      startedRef.current = false;
      reportClientFailure(apiClient, classifySsoRefusal(error));
      setFlow(REFUSED_FLOW);
    };

    signIn
      .sso({
        strategy: CLERK_OAUTH_STRATEGY[provider],
        redirectUrl: redirectUrlComplete,
        redirectCallbackUrl: buildSsoCallbackPath(
          provider,
          redirectUrlComplete
        ),
      })
      .then((result) => {
        if (result?.error) {
          fail(result.error);
        }
      })
      .catch(fail);
  }, [loaded, signIn, redirectUrlComplete, provider, flow.phase, apiClient]);

  const label = DESKTOP_SIGN_IN_PROVIDER_LABEL[provider];
  const leaveForSignIn = (event: MouseEvent<HTMLAnchorElement>) => {
    if (opensElsewhere(event)) {
      return;
    }
    event.preventDefault();
    window.location.assign(fallbackSignInHref);
  };
  const recoveryAction = (variant: "default" | "outline") => (
    <Button asChild className="w-full" variant={variant}>
      <Link href={fallbackSignInHref} onClick={leaveForSignIn}>
        Continue to sign in
      </Link>
    </Button>
  );

  if (flow.phase === RedirectPhase.Failed) {
    return (
      <AuthTransitionPanel
        action={recoveryAction("default")}
        description={FAILURE_DESCRIPTION[flow.failure](label)}
        provider={provider}
        title={handoffFailureTitle(label)}
      />
    );
  }

  const stalled = flow.phase === RedirectPhase.Stalled;
  return (
    <AuthTransitionPanel
      action={stalled ? recoveryAction("outline") : undefined}
      busy
      description={
        stalled ? STILL_WAITING_DESCRIPTION[flow.leg](label) : undefined
      }
      provider={provider}
      title={handoffWaitingTitle(label)}
    />
  );
}

function opensElsewhere(event: MouseEvent<HTMLAnchorElement>): boolean {
  return (
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  );
}
