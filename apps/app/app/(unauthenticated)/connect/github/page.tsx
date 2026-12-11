import {
  DesktopSignInFraming,
  providerForSignInMethod,
} from "@repo/api/src/types/desktop-authorize-url";
import { SignIn } from "@repo/auth/components/sign-in";
import { SignUp } from "@repo/auth/components/sign-up";
import { createMetadata } from "@repo/seo/metadata";
import { env } from "@/env";
import { resolveDesktopBootstrapBrowserRun } from "@/lib/desktop-bootstrap-run";
import {
  buildSignInFallbackHref,
  resolveDesktopEmailHintFromSearchParams,
  resolveDesktopSignInFramingFromSearchParams,
  resolveDesktopSignInMethodFromSearchParams,
  resolveGitHubConnectRedirectFromSearchParams,
} from "@/lib/github-connect-redirect";
import { DesktopBootstrapSignUpGate } from "../../sign-up/desktop-bootstrap-sign-up-gate";
import { GitHubConnectRedirectClient } from "./github-connect-redirect-client";

export const metadata = createMetadata({
  title: "Connecting your account",
  description: "Authorize Closedloop to connect your account.",
});

export default async function ConnectGitHubPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const resolved = await searchParams;
  const target = resolveGitHubConnectRedirectFromSearchParams(
    resolved,
    env.NEXT_PUBLIC_APP_URL
  );
  const method = resolveDesktopSignInMethodFromSearchParams(resolved);
  const provider = providerForSignInMethod(method);
  const browserRun = await resolveDesktopBootstrapBrowserRun();

  if (!provider) {
    const emailHint = resolveDesktopEmailHintFromSearchParams(resolved);
    const initialValues = emailHint ? { emailAddress: emailHint } : undefined;
    if (
      resolveDesktopSignInFramingFromSearchParams(resolved) ===
      DesktopSignInFraming.SignIn
    ) {
      return (
        <DesktopBootstrapSignUpGate browserRun={browserRun}>
          <SignIn
            forceRedirectUrl={target}
            initialValues={initialValues}
            routing="hash"
            signUpForceRedirectUrl={target}
          />
        </DesktopBootstrapSignUpGate>
      );
    }
    return (
      <DesktopBootstrapSignUpGate browserRun={browserRun}>
        <SignUp
          forceRedirectUrl={target}
          initialValues={initialValues}
          routing="hash"
          signInForceRedirectUrl={target}
        />
      </DesktopBootstrapSignUpGate>
    );
  }

  return (
    <DesktopBootstrapSignUpGate browserRun={browserRun}>
      <GitHubConnectRedirectClient
        fallbackSignInHref={buildSignInFallbackHref(target)}
        provider={provider}
        redirectUrlComplete={target}
      />
    </DesktopBootstrapSignUpGate>
  );
}
