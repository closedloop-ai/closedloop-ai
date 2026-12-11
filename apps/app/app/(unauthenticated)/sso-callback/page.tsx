import { createMetadata } from "@repo/seo/metadata";
import { env } from "@/env";
import { resolveDesktopBootstrapBrowserRun } from "@/lib/desktop-bootstrap-run";
import {
  buildSignInFallbackHref,
  GITHUB_CONNECT_REDIRECT_PARAM,
  resolveDesktopSignInProviderFromSearchParams,
  resolveGitHubConnectRedirectFromSearchParams,
  resolveGitHubConnectRedirectTarget,
} from "@/lib/github-connect-redirect";
import { SsoCallbackBootstrapGate } from "./sso-callback-bootstrap-gate";

export const metadata = createMetadata({
  title: "Signing in",
  description: "Completing your sign-in.",
});

export default async function SsoCallbackPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const resolved = await searchParams;
  const fallbackRedirectUrl = resolveGitHubConnectRedirectFromSearchParams(
    resolved,
    env.NEXT_PUBLIC_APP_URL
  );
  const rawRedirectUrl = resolved[GITHUB_CONNECT_REDIRECT_PARAM];
  const signUpTarget = resolveGitHubConnectRedirectTarget(
    Array.isArray(rawRedirectUrl) ? rawRedirectUrl[0] : rawRedirectUrl,
    env.NEXT_PUBLIC_APP_URL
  );
  const browserRun = await resolveDesktopBootstrapBrowserRun();

  return (
    <SsoCallbackBootstrapGate
      browserRun={browserRun}
      callbackProps={{
        fallbackRedirectUrl,
        fallbackSignInHref: buildSignInFallbackHref(fallbackRedirectUrl),
        provider: resolveDesktopSignInProviderFromSearchParams(resolved),
        signUpRedirectUrl: signUpTarget ?? undefined,
      }}
    />
  );
}
