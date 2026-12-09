import { WebUrlProvider } from "@repo/app/shared/components/web-url-provider";
import type { ReactNode } from "react";
import { useDesktopAuth } from "./desktop-auth-provider";
import { useDesktopIdentity } from "./use-desktop-identity";
import { useWebAppOrigin } from "./use-web-app-origin";

/**
 * The web address of a Desktop in-app href (ISS-14491): the origin this
 * Desktop is configured against plus the active org's slug, the same pair the
 * Issues list builds its links from. Unknown until both have settled. Desktop
 * has no tabs, so its lists show no Open in new tab (ISS-14491 D, Daveth Oakhurst
 * 2026-11-24).
 */
export function DesktopWebUrlProvider({
  children,
}: Readonly<{ children: ReactNode }>) {
  const { state } = useDesktopAuth();
  const { identity } = useDesktopIdentity(state.status, state.userId);
  const { origin } = useWebAppOrigin();
  const orgSlug = identity?.organizationSlug;
  return (
    <WebUrlProvider
      newTab={false}
      resolve={(href) =>
        origin && orgSlug ? `${origin}/${orgSlug}${href}` : undefined
      }
    >
      {children}
    </WebUrlProvider>
  );
}
