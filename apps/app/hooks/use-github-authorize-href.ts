import { getGitHubConnectUrl } from "@/lib/integration-connect-urls";

export function useGitHubAuthorizeHref(
  options: { returnTo?: string } = {}
): string {
  return getGitHubConnectUrl("authorize", options);
}
