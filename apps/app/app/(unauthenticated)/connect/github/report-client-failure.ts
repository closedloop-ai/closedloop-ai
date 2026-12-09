import type {
  GitHubClerkLinkClientFailureReport,
  GitHubClerkLinkClientFailureResponse,
} from "@repo/api/src/types/github";
import type { useApiClient } from "@repo/app/shared/api/use-api-client";

const CLIENT_FAILURE_PATH = "/integrations/github/clerk-link/client-failure";

export function reportClientFailure(
  apiClient: ReturnType<typeof useApiClient>,
  report: GitHubClerkLinkClientFailureReport
): void {
  try {
    apiClient
      .post<GitHubClerkLinkClientFailureResponse>(CLIENT_FAILURE_PATH, report)
      .catch(() => {});
  } catch {}
}
