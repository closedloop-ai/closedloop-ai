import type { AuthMethod } from "@repo/app/onboarding/components/auth-methods";
import { useCallback, useState } from "react";
import { useDesktopAuth } from "../../shared-agent-sessions/desktop-auth-provider";
import { signInFailureMessage } from "../../shared-agent-sessions/desktop-sign-in-copy";
import type { DesktopAuthFraming } from "./desktop-auth-copy";
import { signInMethodForAuthMethod } from "./sign-in-method-for-auth-method";

export function useDesktopSignIn(framing: DesktopAuthFraming): {
  pendingMethod: AuthMethod | null;
  error: string | null;
  clearError: () => void;
  onSelect: (method: AuthMethod, email?: string) => Promise<void>;
} {
  const { beginSignIn } = useDesktopAuth();
  const [pendingMethod, setPendingMethod] = useState<AuthMethod | null>(null);
  const [error, setError] = useState<string | null>(null);

  const onSelect = async (method: AuthMethod, email?: string) => {
    setPendingMethod(method);
    setError(null);
    try {
      const result = await beginSignIn(
        signInMethodForAuthMethod(method),
        email,
        framing
      );
      if (!(result.ok || result.reason === "cancelled")) {
        setError(signInFailureMessage(result.reason));
      }
    } catch {
      setError("Sign-in could not be completed. Try again.");
    } finally {
      setPendingMethod(null);
    }
  };

  const clearError = useCallback(() => setError(null), []);

  return { pendingMethod, error, clearError, onSelect };
}
