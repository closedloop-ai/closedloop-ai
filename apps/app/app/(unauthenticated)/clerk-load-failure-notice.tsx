"use client";

import { useClerk } from "@repo/auth/client";
import { Button } from "@repo/design-system/components/ui/button";
import { type ReactNode, useEffect, useRef } from "react";
import { RumErrorSource } from "@/lib/datadog-rum/error-source";
import { reportNextjsError } from "@/lib/datadog-rum/report-error";

const CLERK_LOAD_FAILURE_MESSAGE =
  "Clerk reported an error status on an auth screen";

const FAILURE_TITLE = "Closedloop couldn't finish loading";
const FAILURE_DESCRIPTION =
  "Something blocked this page from loading. Reload to try again.";
const RELOAD_LABEL = "Reload";

const CLERK_ERROR_STATUS = "error";

export const ClerkLoadFailureNotice = () => {
  const clerkFailed = useClerkLoadFailed();
  if (clerkFailed) {
    return <ClerkLoadFailurePanel />;
  }
  return null;
};

export const HideWhenClerkFailed = ({
  children,
}: {
  readonly children: ReactNode;
}) => {
  const clerkFailed = useClerkLoadFailed();
  if (clerkFailed) {
    return null;
  }
  return children;
};

const ClerkLoadFailurePanel = () => {
  const reportedRef = useRef(false);

  useEffect(() => {
    if (reportedRef.current) {
      return;
    }
    reportedRef.current = true;
    reportNextjsError(new Error(CLERK_LOAD_FAILURE_MESSAGE), {
      source: RumErrorSource.ClerkLoad,
    });
  }, []);

  return (
    <div className="flex flex-col gap-3 text-center" role="alert">
      <h1 className="font-semibold text-2xl tracking-tight">{FAILURE_TITLE}</h1>
      <p className="text-muted-foreground text-sm">{FAILURE_DESCRIPTION}</p>
      <Button onClick={() => window.location.reload()}>{RELOAD_LABEL}</Button>
    </div>
  );
};

function useClerkLoadFailed(): boolean {
  return useClerk().status === CLERK_ERROR_STATUS;
}
