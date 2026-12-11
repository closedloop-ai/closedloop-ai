import { fromBase64Url, toBase64Url } from "./base64url";

export const DESKTOP_AUTHORIZE_QUERY_PARAMS = {
  codeChallenge: "code_challenge",
  codeChallengeMethod: "code_challenge_method",
  state: "state",
  redirectUri: "redirect_uri",
  gatewayId: "gateway_id",
  gatewayPublicKey: "gateway_public_key",
  deviceName: "device_name",
  platform: "platform",
  provider: "provider",
  emailHint: "email_hint",
  framing: "framing",
  bootstrapSupported: "bootstrap_supported",
} as const;

export const DESKTOP_BOOTSTRAP_SUPPORTED_TRUE = "1";

export const DESKTOP_BOOTSTRAP_QUERY_PARAM = "desktop_bootstrap";
export const DESKTOP_BOOTSTRAP_TRUE = "1";

export function isDesktopBootstrapValue(value: string | null): boolean {
  return value === DESKTOP_BOOTSTRAP_TRUE;
}

export const DesktopSignInMethod = {
  GitHub: "github",
  Google: "google",
  Email: "email",
} as const;
export type DesktopSignInMethod =
  (typeof DesktopSignInMethod)[keyof typeof DesktopSignInMethod];

const DESKTOP_AUTH_METHODS: readonly string[] =
  Object.values(DesktopSignInMethod);

export function parseDesktopSignInMethod(
  value: string | null | undefined
): DesktopSignInMethod | null {
  return value && DESKTOP_AUTH_METHODS.includes(value)
    ? (value as DesktopSignInMethod)
    : null;
}

export const DesktopSignInProvider = {
  GitHub: "github",
  Google: "google",
} as const;
export type DesktopSignInProvider =
  (typeof DesktopSignInProvider)[keyof typeof DesktopSignInProvider];

const PROVIDER_FOR_SIGN_IN_METHOD = {
  [DesktopSignInMethod.GitHub]: DesktopSignInProvider.GitHub,
  [DesktopSignInMethod.Google]: DesktopSignInProvider.Google,
  [DesktopSignInMethod.Email]: null,
} as const satisfies Record<DesktopSignInMethod, DesktopSignInProvider | null>;

export function providerForSignInMethod(
  method: DesktopSignInMethod
): DesktopSignInProvider | null {
  return PROVIDER_FOR_SIGN_IN_METHOD[method];
}

export function encodeDesktopGatewayPublicKey(pem: string): string {
  return toBase64Url(pem);
}

export function decodeDesktopGatewayPublicKey(value: string): string | null {
  const decoded = fromBase64Url(value);
  return decoded && decoded.length > 0 ? decoded : null;
}

export const DESKTOP_EMAIL_HINT_MAX_LENGTH = 254;

const PLAUSIBLE_EMAIL_RE = /^[^\s@]+@[^\s@]+$/;

const PRINTABLE_ASCII_RE = /^[\x21-\x7e]+$/;

export function encodeDesktopEmailHint(email: string): string | null {
  const trimmed = email.trim();
  return isPlausibleEmailHint(trimmed) ? toBase64Url(trimmed) : null;
}

export function decodeDesktopEmailHint(
  value: string | null | undefined
): string | null {
  if (!value) {
    return null;
  }
  const decoded = fromBase64Url(value);
  return decoded && isPlausibleEmailHint(decoded) ? decoded : null;
}

function isPlausibleEmailHint(value: string): boolean {
  return (
    value.length <= DESKTOP_EMAIL_HINT_MAX_LENGTH &&
    PLAUSIBLE_EMAIL_RE.test(value) &&
    PRINTABLE_ASCII_RE.test(value)
  );
}

export const DesktopSignInFraming = {
  SignUp: "sign-up",
  SignIn: "sign-in",
} as const;
export type DesktopSignInFraming =
  (typeof DesktopSignInFraming)[keyof typeof DesktopSignInFraming];

const DESKTOP_SIGN_IN_FRAMINGS: readonly string[] =
  Object.values(DesktopSignInFraming);

export function parseDesktopSignInFraming(
  value: string | null | undefined
): DesktopSignInFraming | null {
  return value && DESKTOP_SIGN_IN_FRAMINGS.includes(value)
    ? (value as DesktopSignInFraming)
    : null;
}

export const DESKTOP_ACCOUNT_CREATED_QUERY_PARAM = "account_created";

export const DESKTOP_ACCOUNT_CREATED_TRUE = "1";

export function isDesktopAccountCreatedValue(
  value: string | null | undefined
): boolean {
  return value === DESKTOP_ACCOUNT_CREATED_TRUE;
}

export const DESKTOP_AUTHORIZE_PATHNAME =
  "/settings/integrations/desktop/authorize";

export const DESKTOP_OAUTH_CALLBACK_TIMEOUT_MS = 5 * 60_000;

export const DESKTOP_EMAIL_CALLBACK_TIMEOUT_MS = 15 * 60_000;

export const DESKTOP_AUTHORIZE_RUN_COOKIE = "desktop_authorize_run";

export const DESKTOP_AUTHORIZE_RUN_PATHNAME = "/api/desktop/authorize-run";

export const DESKTOP_LOGIN_CANCEL_PATHNAME = `${DESKTOP_AUTHORIZE_RUN_PATHNAME}/cancel`;

const orgScopedDesktopAuthorizePattern = new RegExp(
  `^/[^/]+${DESKTOP_AUTHORIZE_PATHNAME}$`,
  "u"
);

export function isDesktopAuthorizePathname(pathname: string): boolean {
  return (
    pathname === DESKTOP_AUTHORIZE_PATHNAME ||
    orgScopedDesktopAuthorizePattern.test(pathname)
  );
}
