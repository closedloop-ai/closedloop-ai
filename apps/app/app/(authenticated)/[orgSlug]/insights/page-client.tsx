"use client";

import { WebInsightsDataSourceProvider } from "@repo/app/insights/components/insights-data-source-provider";
import { InsightsPage } from "@repo/app/insights/components/insights-page";
import { useGitHubAuthorizeHref } from "@/hooks/use-github-authorize-href";
import { useOrgSlug } from "@/hooks/use-org-slug";

export function InsightsPageClient() {
  const orgSlug = useOrgSlug();
  const githubAuthorizeHref = useGitHubAuthorizeHref({
    returnTo: `/${orgSlug}/insights`,
  });
  return (
    <WebInsightsDataSourceProvider
      githubAuthorizeHref={githubAuthorizeHref}
      teamScopes
    >
      <InsightsPage storageNamespace={orgSlug} />
    </WebInsightsDataSourceProvider>
  );
}
