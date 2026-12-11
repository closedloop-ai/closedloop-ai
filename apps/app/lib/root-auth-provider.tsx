import {
  LEGAL_PRIVACY_PATH,
  LEGAL_TERMS_PATH,
} from "@repo/app/shared/lib/legal-links";
import type { LocalTrustedIdentity } from "@repo/auth/auth-mode";
import { LocalTrustedIdentityProvider } from "@repo/auth/local-trusted-client";
import { AuthProvider } from "@repo/auth/provider";
import type { ReactNode } from "react";
import { env } from "@/env";
import { DESKTOP_LOGIN_CANCEL_PATHNAME } from "./desktop-login-cancel";

export function RootAuthProvider({
  children,
  localTrustedAuthIdentity,
  nonce,
}: {
  readonly children: ReactNode;
  readonly localTrustedAuthIdentity: LocalTrustedIdentity | null;
  readonly nonce: string | undefined;
}) {
  if (localTrustedAuthIdentity) {
    return (
      <LocalTrustedIdentityProvider identity={localTrustedAuthIdentity}>
        {children}
      </LocalTrustedIdentityProvider>
    );
  }
  return (
    <AuthProvider
      afterSignOutUrl={DESKTOP_LOGIN_CANCEL_PATHNAME}
      helpUrl={env.NEXT_PUBLIC_DOCS_URL}
      nonce={nonce}
      privacyUrl={new URL(
        LEGAL_PRIVACY_PATH,
        env.NEXT_PUBLIC_WEB_URL
      ).toString()}
      termsUrl={new URL(LEGAL_TERMS_PATH, env.NEXT_PUBLIC_WEB_URL).toString()}
    >
      {children}
    </AuthProvider>
  );
}
