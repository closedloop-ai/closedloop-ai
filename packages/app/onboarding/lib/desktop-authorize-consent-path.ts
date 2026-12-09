import { isDesktopAuthorizePathname } from "@repo/api/src/types/desktop-authorize-url";

export function isDesktopAuthorizeConsentPath(pathname: string): boolean {
  return isDesktopAuthorizePathname(pathname);
}
