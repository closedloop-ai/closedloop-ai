import {
  DesktopSignInFraming,
  DesktopSignInMethod,
} from "@repo/api/src/types/desktop-authorize-url";
import { useMutation } from "@tanstack/react-query";
import { DesktopAuthStatus } from "../../../shared/contracts";
import { useDesktopAuth } from "../../shared-agent-sessions/desktop-auth-provider";
import { signInFailureMessage } from "../../shared-agent-sessions/desktop-sign-in-copy";

export function useRequestGuestSignIn(): (() => void) | undefined {
  const { state, beginSignIn } = useDesktopAuth();
  const { mutate } = useMutation({
    networkMode: "always",
    mutationFn: async () => {
      const result = await beginSignIn(
        DesktopSignInMethod.Email,
        undefined,
        DesktopSignInFraming.SignIn
      );
      if (!(result.ok || result.reason === "cancelled")) {
        throw new Error(signInFailureMessage(result.reason));
      }
    },
  });

  return state.status === DesktopAuthStatus.SignedOut ? mutate : undefined;
}
