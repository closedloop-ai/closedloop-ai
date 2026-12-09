import { DesktopSignInMethod } from "@repo/api/src/types/desktop-authorize-url";
import type { AuthMethod } from "@repo/app/onboarding/components/auth-methods";

export function signInMethodForAuthMethod(
  method: AuthMethod
): DesktopSignInMethod {
  return SIGN_IN_METHOD_FOR_AUTH_METHOD[method];
}

const SIGN_IN_METHOD_FOR_AUTH_METHOD = {
  github: DesktopSignInMethod.GitHub,
  google: DesktopSignInMethod.Google,
  email: DesktopSignInMethod.Email,
} as const satisfies Record<AuthMethod, DesktopSignInMethod>;
