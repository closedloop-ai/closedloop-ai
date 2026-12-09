import { DESKTOP_LOGIN_CANCEL_PATHNAME as canonicalCancelPathname } from "@repo/api/src/types/desktop-authorize-url";
import { SIGN_IN_PATHNAME } from "./github-connect-redirect";

export const DESKTOP_LOGIN_CANCEL_PATHNAME = canonicalCancelPathname;

export const DESKTOP_LOGIN_CANCEL_SIGN_IN_URL = `${DESKTOP_LOGIN_CANCEL_PATHNAME}?returnTo=${SIGN_IN_PATHNAME}`;

export function buildDesktopLoginCancelHref(state: string): string {
  return `${DESKTOP_LOGIN_CANCEL_PATHNAME}?${new URLSearchParams({ state })}`;
}
