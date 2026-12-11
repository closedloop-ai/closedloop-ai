import { ACCEPT_INVITATION_QUERY_PARAMS } from "@repo/api/src/types/accept-invitation";
import { DESKTOP_AUTHORIZE_QUERY_PARAMS } from "@repo/api/src/types/desktop-authorize-url";

type DesktopAuthorizeParamKey = keyof typeof DESKTOP_AUTHORIZE_QUERY_PARAMS;

const ANALYTICS_SAFE_DESKTOP_AUTHORIZE_PARAMS: readonly DesktopAuthorizeParamKey[] =
  ["codeChallengeMethod", "platform", "provider", "framing"];

const AUTHORIZATION_CODE_PARAM = "code";

const CONNECT_REDIRECT_TARGET_PARAM = "redirect_url";

export const SENSITIVE_QUERY_PARAMS: readonly string[] =
  buildSensitiveQueryParams();

export const ANALYTICS_REDACTION_MARKER = "[redacted]";

export const SENSITIVE_QUERY_PARAM_KEYS: ReadonlySet<string> = new Set(
  SENSITIVE_QUERY_PARAMS
);

function buildSensitiveQueryParams(): readonly string[] {
  const safeKeys = new Set<string>(ANALYTICS_SAFE_DESKTOP_AUTHORIZE_PARAMS);
  const sensitive: string[] = Object.entries(DESKTOP_AUTHORIZE_QUERY_PARAMS)
    .filter(([key]) => !safeKeys.has(key))
    .map(([, wireName]) => wireName);
  sensitive.push(
    AUTHORIZATION_CODE_PARAM,
    CONNECT_REDIRECT_TARGET_PARAM,
    // ISS-15033: an invitation ticket can sign in as the invitee.
    ACCEPT_INVITATION_QUERY_PARAMS.clerkTicket
  );
  return sensitive;
}
