import { Button } from "@closedloop-ai/design-system/components/ui/button";
import { useCallback, useRef, useState } from "react";
import {
  CloudSocketDegradedReason,
  CloudSocketError,
} from "../../shared/cloud-socket-error";
import { CloudStatusKind, useCloudStatus } from "../hooks/use-cloud-status";
import { useDesktopAuth } from "../shared-agent-sessions/desktop-auth-provider";
import { signInPendingMessage } from "../shared-agent-sessions/desktop-sign-in-copy";
import type { DesktopAuthStatus } from "../types/desktop-api";

export function DesktopSessionExpiredBanner() {
  const { state, beginSignIn, cancelSignIn, signOut } = useDesktopAuth();
  const [signingIn, setSigningIn] = useState(false);
  const cloudStatus = useCloudStatus(true);
  const handshakeRefused =
    state.status === "authenticated" &&
    cloudStatus?.kind === CloudStatusKind.Degraded &&
    cloudStatus.reason === CloudSocketDegradedReason.HandshakeRefused;

  const [prompt, setPrompt] = useState<BannerPrompt | null>(null);
  const [ownSignOut, setOwnSignOut] = useState(false);
  if (
    ownSignOut &&
    state.status === "authenticated" &&
    !handshakeRefused &&
    !signingIn
  ) {
    setOwnSignOut(false);
  }
  const cancelRequested = useRef(false);
  const nextPrompt = resolveBannerPrompt(
    state.status,
    handshakeRefused,
    prompt,
    signingIn || ownSignOut
  );
  if (nextPrompt !== prompt) {
    setPrompt(nextPrompt);
  }

  const handleSignIn = useCallback(async () => {
    setSigningIn(true);
    cancelRequested.current = false;
    try {
      if (prompt === BannerPrompt.HandshakeRefused) {
        setOwnSignOut(true);
        await signOut().catch(() => undefined);
        if (cancelRequested.current) {
          return;
        }
      }
      const result = await beginSignIn();
      if (!result.ok && result.reason === "unavailable") {
        setPrompt(null);
      }
    } finally {
      setSigningIn(false);
    }
  }, [beginSignIn, prompt, signOut]);

  const handleCancel = useCallback(() => {
    cancelRequested.current = true;
    cancelSignIn().catch(() => undefined);
  }, [cancelSignIn]);

  if (prompt === null) {
    return null;
  }

  return (
    <div
      className="flex shrink-0 items-center justify-center gap-3 border-b bg-[var(--destructive)]/10 px-4 py-2 text-[var(--foreground)] text-sm"
      role="status"
    >
      <span className="truncate">
        {signingIn
          ? signInPendingMessage(state.status)
          : BANNER_PROMPT_MESSAGE[prompt]}
      </span>
      {signingIn ? (
        <Button onClick={handleCancel} size="sm" variant="ghost">
          Cancel
        </Button>
      ) : (
        <Button onClick={handleSignIn} size="sm" variant="default">
          Sign in
        </Button>
      )}
    </div>
  );
}

const BannerPrompt = {
  SessionExpired: "session_expired",
  HandshakeRefused: "handshake_refused",
} as const;
type BannerPrompt = (typeof BannerPrompt)[keyof typeof BannerPrompt];

const BANNER_PROMPT_MESSAGE: Record<BannerPrompt, string> = {
  [BannerPrompt.SessionExpired]:
    "Your session expired. Sign in to reconnect and load your data.",
  [BannerPrompt.HandshakeRefused]: CloudSocketError.HandshakeRefused,
};

function resolveBannerPrompt(
  status: DesktopAuthStatus,
  handshakeRefused: boolean,
  latched: BannerPrompt | null,
  ownReconnect: boolean
): BannerPrompt | null {
  if (status === "refresh_failed") {
    return BannerPrompt.SessionExpired;
  }
  if (handshakeRefused) {
    return BannerPrompt.HandshakeRefused;
  }
  if (status === "authenticated") {
    return null;
  }
  if (latched === BannerPrompt.HandshakeRefused && !ownReconnect) {
    return null;
  }
  return latched;
}
