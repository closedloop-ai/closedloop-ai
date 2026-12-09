import { Button } from "@closedloop-ai/design-system/components/ui/button";
import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import {
  type BridgeStore,
  createBridgeStore,
} from "../shared-agent-sessions/bridge-store";
import { useDesktopAuth } from "../shared-agent-sessions/desktop-auth-provider";
import type { DesktopExistingUserResolution } from "../types/desktop-api";

const RESOLUTION_NONE: DesktopExistingUserResolution = {
  kind: "none",
  dismissed: false,
};

function hasResolutionBridge(): boolean {
  return typeof window.desktopApi?.getExistingUserResolution === "function";
}

type ResolutionStore = BridgeStore<DesktopExistingUserResolution>;

function createResolutionStore(): ResolutionStore {
  return createBridgeStore<DesktopExistingUserResolution>({
    hasBridge: hasResolutionBridge,
    pull: () =>
      window.desktopApi.getExistingUserResolution?.() ??
      RESOLUTION_NONE_PROMISE,
    subscribe: (onChange) =>
      window.desktopApi.onExistingUserResolutionChanged?.(onChange),
    initial: RESOLUTION_NONE,
    fallback: RESOLUTION_NONE,
  });
}

const RESOLUTION_NONE_PROMISE: Promise<DesktopExistingUserResolution> =
  Promise.resolve(RESOLUTION_NONE);

export function DesktopSyncPrompt() {
  const { beginSignIn } = useDesktopAuth();
  const [signingIn, setSigningIn] = useState(false);

  const storeRef = useRef<ResolutionStore | null>(null);
  if (storeRef.current === null) {
    storeRef.current = createResolutionStore();
  }
  const store = storeRef.current;
  const resolution = useSyncExternalStore(store.subscribe, store.getSnapshot);

  const handleSignIn = useCallback(async () => {
    setSigningIn(true);
    try {
      await beginSignIn();
    } finally {
      setSigningIn(false);
    }
  }, [beginSignIn]);

  const handleDismiss = useCallback(() => {
    window.desktopApi.dismissExistingUserPrompt?.().catch(() => undefined);
  }, []);

  if (resolution.kind !== "prompt" || resolution.dismissed) {
    return null;
  }

  return (
    <div
      className="flex shrink-0 items-center justify-center gap-3 border-b bg-[var(--muted)]/40 px-4 py-2 text-[var(--foreground)] text-sm"
      role="status"
    >
      <span className="truncate">
        {signingIn
          ? "Opening your browser to sign in…"
          : "Sign in with GitHub to sync this device to your account. Your local access keeps working either way."}
      </span>
      <Button
        disabled={signingIn}
        onClick={handleSignIn}
        size="sm"
        variant="default"
      >
        Sign in with GitHub
      </Button>
      <Button
        disabled={signingIn}
        onClick={handleDismiss}
        size="sm"
        variant="ghost"
      >
        Not now
      </Button>
    </div>
  );
}
