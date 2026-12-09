import { isDesktopAuthorizePathname } from "@repo/api/src/types/desktop-authorize-url";
import {
  GITHUB_CONNECT_REDIRECT_PARAM,
  resolveGitHubConnectRedirectTarget,
} from "./github-connect-redirect";

export const DESKTOP_ORG_RETURN_PATHNAME = "/api/desktop/org-return";

export const DESKTOP_ORG_RETURN_PARAM = GITHUB_CONNECT_REDIRECT_PARAM;

export function isDesktopAuthorizeRunPathname(pathname: string): boolean {
  return isDesktopAuthorizePathname(pathname);
}

export function resolveDesktopAuthorizeReturnTarget(
  rawTarget: string | null | undefined,
  appOrigin: string
): string | null {
  const sameOriginTarget = resolveGitHubConnectRedirectTarget(
    rawTarget,
    appOrigin
  );
  if (sameOriginTarget === null) {
    return null;
  }

  const parsed = safeParsePathname(sameOriginTarget, appOrigin);
  if (parsed === null || !isDesktopAuthorizeRunPathname(parsed)) {
    return null;
  }

  return sameOriginTarget;
}

export function buildDesktopOrgReturnHref(target: string): string {
  return `${DESKTOP_ORG_RETURN_PATHNAME}?${DESKTOP_ORG_RETURN_PARAM}=${encodeURIComponent(target)}`;
}

function safeParsePathname(target: string, appOrigin: string): string | null {
  try {
    return new URL(target, appOrigin).pathname;
  } catch {
    return null;
  }
}
