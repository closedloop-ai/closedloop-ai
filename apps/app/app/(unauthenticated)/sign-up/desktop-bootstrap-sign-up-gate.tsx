"use client";

import { CLERK_SESSION_TASK_CHOOSE_ORGANIZATION } from "@repo/api/src/types/desktop-bootstrap";
import { AuthTransitionPanel } from "@repo/app/onboarding/components/auth-transition-panel";
import { useDesktopBootstrapAuthorize } from "@repo/app/onboarding/hooks/use-desktop-bootstrap-authorize";
import {
  buildLoopbackRedirectUrl,
  redirectToDesktopLoopback,
} from "@repo/app/onboarding/lib/desktop-authorize-redirect";
import { clearDesktopAuthorizeRun } from "@repo/app/onboarding/lib/desktop-authorize-run-client";
import { getAuthorizeMintErrorCopy } from "@repo/app/onboarding/lib/desktop-authorize-state";
import { ApiError } from "@repo/app/shared/api/api-error";
import { useOrganizationList, useSession } from "@repo/auth/client";
import { Button } from "@repo/design-system/components/ui/button";
import type { ReactNode } from "react";
import { useCallback, useEffect, useRef } from "react";
import type { DesktopBootstrapBrowserRun } from "@/lib/desktop-bootstrap-run";
import { desktopRunCreatedAccount } from "@/lib/desktop-run-created-account";

export function DesktopBootstrapSignUpGate({
  browserRun,
  children,
}: {
  readonly browserRun: DesktopBootstrapBrowserRun | null;
  readonly children: ReactNode;
}) {
  const { isLoaded, session } = useSession();
  const awaitingOrganization =
    isLoaded && canHandBackDesktopBootstrap(browserRun, session);
  // ISS-15004 (PRD-856 R10.1/R10.2): the hand-back is what makes Desktop create
  // an organization, so a pending invitation is looked for first and, when one
  // exists, left to Clerk's own choose-organization task, which lists it. Only
  // asked for while the hand-back is the next step.
  const { userInvitations } = useOrganizationList(
    awaitingOrganization ? { userInvitations: true } : undefined
  );
  const invitationCheck = awaitingOrganization
    ? resolveInvitationCheck(userInvitations)
    : InvitationCheck.Clear;

  if (invitationCheck === InvitationCheck.Pending) {
    return children;
  }
  if (awaitingOrganization && invitationCheck === InvitationCheck.Checking) {
    return <ReturningToDesktopPanel />;
  }

  if (awaitingOrganization && browserRun && session) {
    const user = session.user;
    const accountCreated = desktopRunCreatedAccount(
      browserRun,
      user.createdAt
        ? { id: user.id, createdAt: user.createdAt.getTime() }
        : null
    );
    return (
      <DesktopBootstrapHandback
        accountCreated={accountCreated}
        browserRun={browserRun}
      />
    );
  }

  return children;
}

function DesktopBootstrapHandback({
  accountCreated,
  browserRun,
}: {
  readonly accountCreated: boolean;
  readonly browserRun: DesktopBootstrapBrowserRun;
}) {
  const mint = useDesktopBootstrapAuthorize();
  const { mutate, reset } = mint;
  const started = useRef(false);

  const startMint = useCallback(() => {
    if (started.current) {
      return;
    }
    started.current = true;
    mutate(
      {
        codeChallenge: browserRun.codeChallenge,
        codeChallengeMethod: browserRun.codeChallengeMethod,
        gatewayId: browserRun.gatewayId,
        gatewayPublicKeyPem: browserRun.gatewayPublicKeyPem,
        redirectUri: browserRun.redirectUri,
        webAppOrigin: globalThis.location.origin,
      },
      {
        onSuccess: async (result) => {
          await clearDesktopAuthorizeRun();
          redirectToDesktopLoopback(
            buildLoopbackRedirectUrl(
              browserRun.redirectUri,
              result.code,
              browserRun.state,
              accountCreated,
              true
            )
          );
        },
      }
    );
  }, [accountCreated, browserRun, mutate]);

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) {
        startMint();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [startMint]);

  if (mint.isError) {
    const copy = getAuthorizeMintErrorCopy(mintErrorStatus(mint.error));
    return (
      <AuthTransitionPanel
        action={
          copy.retryable ? (
            <Button
              onClick={() => {
                started.current = false;
                reset();
                startMint();
              }}
              variant="outline"
            >
              Try again
            </Button>
          ) : undefined
        }
        description={copy.description}
        title={copy.title}
      />
    );
  }

  return <ReturningToDesktopPanel />;
}

function ReturningToDesktopPanel() {
  return (
    <AuthTransitionPanel
      busy
      description="Handing you back to the desktop app. You can close this tab."
      title="Returning to desktop…"
    />
  );
}

const InvitationCheck = {
  Checking: "checking",
  Clear: "clear",
  Pending: "pending",
} as const;
type InvitationCheck = (typeof InvitationCheck)[keyof typeof InvitationCheck];

/**
 * `Pending` only for a reported invitation. A failed read falls through to the
 * hand-back, which is what shipped before this check: stranding a desktop
 * sign-up on a lookup error would be the larger harm.
 */
function resolveInvitationCheck(
  invitations: ReturnType<typeof useOrganizationList>["userInvitations"]
): InvitationCheck {
  if (!invitations) {
    return InvitationCheck.Checking;
  }
  if (invitations.isError === true) {
    return InvitationCheck.Clear;
  }
  if ((invitations.data?.length ?? 0) > 0) {
    return InvitationCheck.Pending;
  }
  return invitations.isLoading === true || invitations.isFetching === true
    ? InvitationCheck.Checking
    : InvitationCheck.Clear;
}

function mintErrorStatus(error: unknown): number | undefined {
  return error instanceof ApiError ? error.status : undefined;
}

export function canHandBackDesktopBootstrap(
  browserRun: DesktopBootstrapBrowserRun | null,
  session: ReturnType<typeof useSession>["session"]
): boolean {
  return Boolean(
    browserRun?.bootstrapSupported &&
      session?.currentTask?.key === CLERK_SESSION_TASK_CHOOSE_ORGANIZATION &&
      (browserRun.userId === undefined || browserRun.userId === session.user.id)
  );
}
