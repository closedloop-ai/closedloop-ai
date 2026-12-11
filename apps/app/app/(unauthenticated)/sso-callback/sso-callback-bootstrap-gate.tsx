"use client";

import { useSession } from "@repo/auth/client";
import { useState } from "react";
import type { DesktopBootstrapBrowserRun } from "@/lib/desktop-bootstrap-run";
import {
  canHandBackDesktopBootstrap,
  DesktopBootstrapSignUpGate,
} from "../sign-up/desktop-bootstrap-sign-up-gate";
import {
  SsoCallbackClient,
  type SsoCallbackClientProps,
} from "./sso-callback-client";

export function SsoCallbackBootstrapGate({
  browserRun,
  callbackProps,
}: {
  readonly browserRun: DesktopBootstrapBrowserRun | null;
  readonly callbackProps: Omit<SsoCallbackClientProps, "startCallback">;
}) {
  const { isLoaded, session } = useSession();
  const [callbackStarted, setCallbackStarted] = useState(false);
  if (
    isLoaded &&
    !callbackStarted &&
    !canHandBackDesktopBootstrap(browserRun, session)
  ) {
    setCallbackStarted(true);
  }

  if (callbackStarted) {
    return <SsoCallbackClient {...callbackProps} />;
  }

  return (
    <DesktopBootstrapSignUpGate browserRun={browserRun}>
      <SsoCallbackClient {...callbackProps} startCallback={false} />
    </DesktopBootstrapSignUpGate>
  );
}
