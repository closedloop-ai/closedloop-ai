import { DesktopSignInProvider } from "@repo/api/src/types/desktop-authorize-url";

export const CLERK_OAUTH_STRATEGY = {
  [DesktopSignInProvider.GitHub]: "oauth_github",
  [DesktopSignInProvider.Google]: "oauth_google",
} as const satisfies Record<DesktopSignInProvider, string>;
