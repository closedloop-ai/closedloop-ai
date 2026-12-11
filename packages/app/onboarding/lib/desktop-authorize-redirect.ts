import {
  DESKTOP_ACCOUNT_CREATED_QUERY_PARAM,
  DESKTOP_ACCOUNT_CREATED_TRUE,
  DESKTOP_BOOTSTRAP_QUERY_PARAM,
  DESKTOP_BOOTSTRAP_TRUE,
} from "@repo/api/src/types/desktop-authorize-url";

export function buildLoopbackRedirectUrl(
  redirectUri: string,
  code: string,
  state: string,
  accountCreated = false,
  desktopBootstrap = false
): string {
  const url = new URL(redirectUri);
  url.searchParams.set("code", code);
  url.searchParams.set("state", state);
  if (accountCreated) {
    url.searchParams.set(
      DESKTOP_ACCOUNT_CREATED_QUERY_PARAM,
      DESKTOP_ACCOUNT_CREATED_TRUE
    );
  }
  if (desktopBootstrap) {
    url.searchParams.set(DESKTOP_BOOTSTRAP_QUERY_PARAM, DESKTOP_BOOTSTRAP_TRUE);
  }
  return url.toString();
}

export const DESKTOP_AUTHORIZE_ACCESS_DENIED = "access_denied";

export function buildLoopbackCancelUrl(
  redirectUri: string,
  state: string
): string {
  const url = new URL(redirectUri);
  url.searchParams.set("error", DESKTOP_AUTHORIZE_ACCESS_DENIED);
  url.searchParams.set("state", state);
  return url.toString();
}

export function redirectToDesktopLoopback(url: string): void {
  globalThis.location.replace(url);
}
