"use client";

import {
  AuthRejectionReason,
  clearAuthRejection,
  getAuthRejectionReason,
  isIdentityProbeAuthRejection,
  subscribeAuthRejection,
} from "@repo/app/shared/query/auth-rejection-store";
import { useCurrentUser, userKeys } from "@repo/app/users/hooks/use-users";
import { useClerk } from "@repo/auth/client";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@repo/design-system/components/ui/alert";
import { Button } from "@repo/design-system/components/ui/button";
import { useQueryClient } from "@tanstack/react-query";
import { AlertCircleIcon } from "lucide-react";
import {
  type ReactNode,
  useCallback,
  useState,
  useSyncExternalStore,
} from "react";
import { DESKTOP_LOGIN_CANCEL_SIGN_IN_URL } from "@/lib/desktop-login-cancel";

type WorkspaceAuthGuardProps = {
  readonly children: ReactNode;
};

export function WorkspaceAuthGuard({ children }: WorkspaceAuthGuardProps) {
  const queryClient = useQueryClient();
  const { signOut } = useClerk();
  const [signOutFailed, setSignOutFailed] = useState(false);
  const { error, isError } = useCurrentUser({
    retry: false,
  });

  const crossQueryRejectionReason = useSyncExternalStore(
    subscribeAuthRejection,
    getAuthRejectionReason,
    getServerAuthRejectionReason
  );

  const handleRetry = useCallback(() => {
    setSignOutFailed(false);
    clearAuthRejection();
    queryClient.invalidateQueries({ queryKey: userKeys.currentUser() });
  }, [queryClient]);

  const handleSignIn = useCallback(() => {
    setSignOutFailed(false);
    signOut({ redirectUrl: DESKTOP_LOGIN_CANCEL_SIGN_IN_URL }).catch(() => {
      setSignOutFailed(true);
    });
  }, [signOut]);

  const copy = resolveAuthFailureCopy(
    isError ? error : null,
    crossQueryRejectionReason
  );

  if (!copy) {
    return <>{children}</>;
  }

  return (
    <div className="flex h-full flex-1 items-center justify-center p-6">
      <Alert className="max-w-md" variant="error">
        <AlertCircleIcon />
        <AlertTitle>{copy.title}</AlertTitle>
        <AlertDescription>
          <p>{copy.description}</p>
          {signOutFailed ? (
            <p className="mt-2">
              We couldn't start the sign-in flow. Retry, or reload the page and
              try again.
            </p>
          ) : null}
          <div className="mt-3 flex gap-2">
            {copy.actions.map((action, index) => (
              <Button
                key={action}
                onClick={
                  action === AuthFailureAction.Retry
                    ? handleRetry
                    : handleSignIn
                }
                size="sm"
                variant={index === 0 ? "default" : "outline"}
              >
                {AUTH_FAILURE_ACTION_LABELS[action]}
              </Button>
            ))}
          </div>
        </AlertDescription>
      </Alert>
    </div>
  );
}

const AuthFailureAction = {
  SignIn: "sign-in",
  Retry: "retry",
} as const;
type AuthFailureAction =
  (typeof AuthFailureAction)[keyof typeof AuthFailureAction];

const AUTH_FAILURE_ACTION_LABELS: Record<AuthFailureAction, string> = {
  [AuthFailureAction.SignIn]: "Sign in",
  [AuthFailureAction.Retry]: "Retry",
};

type AuthFailureCopy = {
  title: string;
  description: string;
  actions: readonly AuthFailureAction[];
};

const SESSION_EXPIRED_COPY: AuthFailureCopy = {
  title: "Your session expired",
  description:
    "Sign in to reconnect and load your data. Retry only if this was a brief interruption.",
  actions: [AuthFailureAction.SignIn, AuthFailureAction.Retry],
};

const ORG_UNCONFIRMED_COPY: AuthFailureCopy = {
  title: "We couldn't confirm your organization",
  description:
    "Your organization access may have changed, or the switch didn't finish. Retry to reload it, or sign in again if that doesn't clear it.",
  actions: [AuthFailureAction.Retry, AuthFailureAction.SignIn],
};

const ORG_UNVERIFIABLE_COPY: AuthFailureCopy = {
  title: "We couldn't check your organization",
  description:
    "This is on our side, not yours — your access hasn't changed. Try again in a moment.",
  actions: [AuthFailureAction.Retry],
};

const AUTH_REJECTION_COPY: Record<AuthRejectionReason, AuthFailureCopy> = {
  [AuthRejectionReason.SessionExpired]: SESSION_EXPIRED_COPY,
  [AuthRejectionReason.OrgUnconfirmed]: ORG_UNCONFIRMED_COPY,
  [AuthRejectionReason.OrgUnverifiable]: ORG_UNVERIFIABLE_COPY,
};

function getServerAuthRejectionReason(): AuthRejectionReason | null {
  return null;
}

function resolveAuthFailureCopy(
  error: unknown,
  crossQueryRejectionReason: AuthRejectionReason | null
): AuthFailureCopy | null {
  if (crossQueryRejectionReason !== null) {
    return AUTH_REJECTION_COPY[crossQueryRejectionReason];
  }
  if (isIdentityProbeAuthRejection(error)) {
    return SESSION_EXPIRED_COPY;
  }
  return null;
}
