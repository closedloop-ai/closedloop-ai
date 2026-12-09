import {
  GITHUB_CLERK_LINK_PATH,
  GITHUB_RESUME_INSTALLATION_ID_PARAM,
} from "@repo/api/src/types/github-clerk-link";
import { auth } from "@repo/auth/server";
import { createMetadata } from "@repo/seo/metadata";
import { getCanonicalBranchViewReturnPath } from "@/app/api/integrations/github/github-return-path";
import { ClerkGitHubLinkClient } from "./clerk-github-link-client";

export const metadata = createMetadata({
  title: "Connecting GitHub",
  description: "Link your GitHub account to Closedloop.",
});

const DEFAULT_RETURN_PATH = "/settings";

const NUMERIC_INSTALLATION_ID_PATTERN = /^\d{1,20}$/u;

export default async function ClerkGitHubLinkPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const resolved = await searchParams;
  const rawReturnTo =
    typeof resolved.returnTo === "string" ? resolved.returnTo : null;
  const { orgSlug } = await auth();
  const returnToPath =
    getCanonicalBranchViewReturnPath(rawReturnTo, { orgSlug }) ??
    DEFAULT_RETURN_PATH;
  const resumePath =
    rawReturnTo === null
      ? GITHUB_CLERK_LINK_PATH
      : `${GITHUB_CLERK_LINK_PATH}?returnTo=${encodeURIComponent(rawReturnTo)}`;
  const rawResumeInstallationId =
    typeof resolved[GITHUB_RESUME_INSTALLATION_ID_PARAM] === "string"
      ? (resolved[GITHUB_RESUME_INSTALLATION_ID_PARAM] as string)
      : null;
  const resumeInstallationId =
    rawResumeInstallationId &&
    NUMERIC_INSTALLATION_ID_PATTERN.test(rawResumeInstallationId)
      ? rawResumeInstallationId
      : null;
  return (
    <ClerkGitHubLinkClient
      resumeInstallationId={resumeInstallationId}
      resumePath={resumePath}
      returnToPath={returnToPath}
    />
  );
}
