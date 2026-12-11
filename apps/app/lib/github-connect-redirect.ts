import {
  DESKTOP_AUTHORIZE_PATHNAME,
  DESKTOP_AUTHORIZE_QUERY_PARAMS,
  DesktopSignInFraming,
  DesktopSignInMethod,
  DesktopSignInProvider,
  decodeDesktopEmailHint,
  parseDesktopSignInFraming,
  parseDesktopSignInMethod,
  providerForSignInMethod,
} from "@repo/api/src/types/desktop-authorize-url";

export const GITHUB_CONNECT_PATHNAME = "/connect/github";

export const GITHUB_CONNECT_REDIRECT_PARAM = "redirect_url";

export function shouldDeepLinkGitHubConnect(pathname: string): boolean {
  return pathname === DESKTOP_AUTHORIZE_PATHNAME;
}

export function resolveGitHubConnectRedirectTarget(
  rawRedirectUrl: string | null | undefined,
  appOrigin: string
): string | null {
  if (!rawRedirectUrl) {
    return null;
  }

  const origin = safeParseUrl(appOrigin);
  if (!origin) {
    return null;
  }

  const parsed = safeParseUrl(rawRedirectUrl, origin);
  if (!parsed || parsed.origin !== origin.origin) {
    return null;
  }

  return `${parsed.pathname}${parsed.search}`;
}

export function buildGitHubConnectRedirectUrl(requestUrl: URL): URL {
  const target = `${requestUrl.pathname}${requestUrl.search}`;
  const deepLink = new URL(GITHUB_CONNECT_PATHNAME, requestUrl.origin);
  deepLink.searchParams.set(GITHUB_CONNECT_REDIRECT_PARAM, target);

  const method = parseDesktopSignInMethod(
    requestUrl.searchParams.get(DESKTOP_AUTHORIZE_QUERY_PARAMS.provider)
  );
  if (method) {
    deepLink.searchParams.set(DESKTOP_AUTHORIZE_QUERY_PARAMS.provider, method);
  }

  if (method === DesktopSignInMethod.Email) {
    const rawEmailHint = requestUrl.searchParams.get(
      DESKTOP_AUTHORIZE_QUERY_PARAMS.emailHint
    );
    if (rawEmailHint && decodeDesktopEmailHint(rawEmailHint)) {
      deepLink.searchParams.set(
        DESKTOP_AUTHORIZE_QUERY_PARAMS.emailHint,
        rawEmailHint
      );
    }
    const framing = parseDesktopSignInFraming(
      requestUrl.searchParams.get(DESKTOP_AUTHORIZE_QUERY_PARAMS.framing)
    );
    if (framing) {
      deepLink.searchParams.set(
        DESKTOP_AUTHORIZE_QUERY_PARAMS.framing,
        framing
      );
    }
  }

  return deepLink;
}

export const GITHUB_CONNECT_DEFAULT_TARGET = "/";

export function resolveGitHubConnectRedirectFromSearchParams(
  searchParams: Record<string, string | string[] | undefined>,
  appOrigin: string
): string {
  const raw = searchParams[GITHUB_CONNECT_REDIRECT_PARAM];
  const rawRedirectUrl = Array.isArray(raw) ? raw[0] : raw;

  return (
    resolveGitHubConnectRedirectTarget(rawRedirectUrl, appOrigin) ??
    GITHUB_CONNECT_DEFAULT_TARGET
  );
}

export function resolveDesktopSignInProviderFromSearchParams(
  searchParams: Record<string, string | string[] | undefined>
): DesktopSignInProvider {
  return (
    providerForSignInMethod(
      resolveDesktopSignInMethodFromSearchParams(searchParams)
    ) ?? DesktopSignInProvider.GitHub
  );
}

export function resolveDesktopSignInMethodFromSearchParams(
  searchParams: Record<string, string | string[] | undefined>
): DesktopSignInMethod {
  const raw = searchParams[DESKTOP_AUTHORIZE_QUERY_PARAMS.provider];
  const rawMethod = Array.isArray(raw) ? raw[0] : raw;

  return parseDesktopSignInMethod(rawMethod) ?? DesktopSignInMethod.GitHub;
}

export function resolveDesktopEmailHintFromSearchParams(
  searchParams: Record<string, string | string[] | undefined>
): string | null {
  const raw = searchParams[DESKTOP_AUTHORIZE_QUERY_PARAMS.emailHint];
  const rawHint = Array.isArray(raw) ? raw[0] : raw;

  return decodeDesktopEmailHint(rawHint);
}

export function resolveDesktopSignInFramingFromSearchParams(
  searchParams: Record<string, string | string[] | undefined>
): DesktopSignInFraming {
  const raw = searchParams[DESKTOP_AUTHORIZE_QUERY_PARAMS.framing];
  const rawFraming = Array.isArray(raw) ? raw[0] : raw;

  return parseDesktopSignInFraming(rawFraming) ?? DesktopSignInFraming.SignUp;
}

function safeParseUrl(value: string, base?: URL): URL | null {
  try {
    return new URL(value, base);
  } catch {
    return null;
  }
}

export const SIGN_IN_PATHNAME = "/sign-in";

export const AUTH_TRANSITION_TIMEOUT_MS = 10_000;

export const DESKTOP_SIGN_IN_PROVIDER_LABEL = {
  [DesktopSignInProvider.GitHub]: "GitHub",
  [DesktopSignInProvider.Google]: "Google",
} as const satisfies Record<DesktopSignInProvider, string>;

export function buildSignInFallbackHref(target: string): string {
  if (target === GITHUB_CONNECT_DEFAULT_TARGET) {
    return SIGN_IN_PATHNAME;
  }
  return `${SIGN_IN_PATHNAME}?${GITHUB_CONNECT_REDIRECT_PARAM}=${encodeURIComponent(target)}`;
}
