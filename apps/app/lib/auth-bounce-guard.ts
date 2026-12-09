export const AUTH_RETURN_PARAM = "redirect_url";

export const AUTH_BOUNCE_COOKIE = "cl_auth_bounce";
export const AUTH_BOUNCE_COOKIE_MAX_AGE_SECONDS = 120;

export const AUTH_BOUNCE_CEILING = 3;

const CLERK_SESSION_COOKIE_PREFIXES: readonly string[] = [
  "__session",
  "__client_uat",
  "__clerk",
  "__refresh",
];

const CLERK_SIGNED_IN_CLAIM_PREFIX = "__client_uat";
const CLERK_SIGNED_OUT_CLAIM_VALUE = "0";

const AUTH_ENTRY_PATHS: readonly string[] = ["/sign-up", "/sign-in"];

export const AuthBounceAction = {
  Count: "count",
  Break: "break",
} as const;
export type AuthBounceAction =
  (typeof AuthBounceAction)[keyof typeof AuthBounceAction];

export type AuthBounceRequest = {
  readonly pathname: string;
  readonly searchParams: URLSearchParams;
  readonly bounceCookieValue: string | undefined;
  readonly cookies: readonly {
    readonly name: string;
    readonly value: string;
  }[];
  readonly isSignedIn: boolean;
};

export type AuthBounceDecision =
  | { readonly action: typeof AuthBounceAction.Count; readonly count: number }
  | {
      readonly action: typeof AuthBounceAction.Break;
      readonly staleSessionCookieNames: readonly string[];
    };

export function isAuthBounceCandidate(
  pathname: string,
  searchParams: URLSearchParams
): boolean {
  return isAuthEntryPath(pathname) && searchParams.has(AUTH_RETURN_PARAM);
}

export function resolveAuthBounce(
  request: AuthBounceRequest
): AuthBounceDecision | null {
  if (!isAuthBounceCandidate(request.pathname, request.searchParams)) {
    return null;
  }
  if (request.isSignedIn) {
    return null;
  }
  if (!claimsSignedIn(request.cookies)) {
    return null;
  }
  const staleSessionCookieNames = selectClerkSessionCookieNames(
    request.cookies.map(({ name }) => name)
  );
  if (staleSessionCookieNames.length === 0) {
    return null;
  }

  const count = parseBounceCount(request.bounceCookieValue) + 1;
  if (count > AUTH_BOUNCE_CEILING) {
    return { action: AuthBounceAction.Break, staleSessionCookieNames };
  }
  return { action: AuthBounceAction.Count, count };
}

export function buildAuthBounceBreakUrl(url: URL): URL {
  const target = new URL(url.toString());
  target.searchParams.delete(AUTH_RETURN_PARAM);
  return target;
}

function isAuthEntryPath(pathname: string): boolean {
  return AUTH_ENTRY_PATHS.some(
    (entry) => pathname === entry || pathname.startsWith(`${entry}/`)
  );
}

function claimsSignedIn(
  cookies: readonly { readonly name: string; readonly value: string }[]
): boolean {
  const signedInClaim = cookies.find(({ name }) =>
    name.startsWith(CLERK_SIGNED_IN_CLAIM_PREFIX)
  );
  if (signedInClaim) {
    return (
      signedInClaim.value !== "" &&
      signedInClaim.value !== CLERK_SIGNED_OUT_CLAIM_VALUE
    );
  }
  return cookies.some(
    ({ name, value }) => name.startsWith("__session") && value !== ""
  );
}

function selectClerkSessionCookieNames(
  cookieNames: readonly string[]
): readonly string[] {
  return cookieNames.filter((name) =>
    CLERK_SESSION_COOKIE_PREFIXES.some((prefix) => name.startsWith(prefix))
  );
}

function parseBounceCount(value: string | undefined): number {
  if (!value) {
    return 0;
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    return 0;
  }
  return Math.min(AUTH_BOUNCE_CEILING, parsed);
}

export function buildStaleSessionCookieDeletions(
  names: readonly string[],
  host: string
): readonly {
  readonly name: string;
  readonly path: string;
  readonly domain?: string;
}[] {
  const parentDomain = resolveParentDomain(host);
  return names.flatMap((name) => {
    const hostOnly = { name, path: "/" };
    if (!parentDomain) {
      return [hostOnly];
    }
    return [hostOnly, { domain: `.${parentDomain}`, name, path: "/" }];
  });
}

function resolveParentDomain(host: string): string | null {
  const hostname = host.split(":")[0] ?? "";
  const labels = hostname.split(".");
  if (labels.length < 3) {
    return null;
  }
  return labels.slice(1).join(".");
}

export function serializeCookieDeletion(deletion: {
  readonly name: string;
  readonly path: string;
  readonly domain?: string;
}): string {
  const attributes = [
    `${deletion.name}=`,
    `Path=${deletion.path}`,
    "Expires=Thu, 01 Jan 1970 00:00:00 GMT",
    "Max-Age=0",
  ];
  if (deletion.domain) {
    attributes.splice(2, 0, `Domain=${deletion.domain}`);
  }
  return attributes.join("; ");
}
