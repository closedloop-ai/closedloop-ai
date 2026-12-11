import { GITHUB_CLERK_LINK_PATH } from "@repo/api/src/types/github-clerk-link";
import { GOOGLE_OAUTH_CONNECT_PATH } from "@repo/api/src/types/integration-connect-routes";

export function getGitHubConnectUrl(
  mode: "authorize" | "install" = "authorize",
  options: { returnTo?: string } = {}
): string {
  const params = new URLSearchParams();
  if (mode === "install") {
    params.set("install", "true");
  }
  if (options.returnTo) {
    params.set("returnTo", options.returnTo);
  }
  const query = params.toString();
  const base =
    mode === "authorize" ? GITHUB_CLERK_LINK_PATH : "/api/integrations/github";
  if (query) {
    return `${base}?${query}`;
  }
  return base;
}

export function getGoogleOAuthUrl(): string {
  return GOOGLE_OAUTH_CONNECT_PATH;
}
