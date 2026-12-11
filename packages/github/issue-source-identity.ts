import {
  normalizeRepoFullName,
  parseRepositoryFullName,
} from "@repo/api/src/types/branch-repository";
import { z } from "zod";

const sourceIdentitySchema = z.object({
  html_url: z.url(),
  repository_url: z.url().optional(),
  number: z.number().int().positive().safe(),
});

export function readGitHubIssueSourceIdentity(input: unknown) {
  const parsed = sourceIdentitySchema.safeParse(input);
  if (!parsed.success) {
    return null;
  }
  const html = new URL(parsed.data.html_url);
  const [, owner, repo, kind, number, ...extra] = html.pathname.split("/");
  if (
    !(
      trustedUrl(html, "github.com") &&
      owner &&
      repo &&
      kind === "issues" &&
      String(parsed.data.number) === number &&
      extra.length === 0
    )
  ) {
    return null;
  }
  const identity = parseRepositoryFullName(
    normalizeRepoFullName(`${owner}/${repo}`)
  );
  if (!identity) {
    return null;
  }
  if (parsed.data.repository_url) {
    const api = new URL(parsed.data.repository_url);
    const [, root, apiOwner, apiRepo, ...suffix] = api.pathname.split("/");
    if (
      !(
        trustedUrl(api, "api.github.com") &&
        root === "repos" &&
        apiOwner &&
        apiRepo &&
        suffix.length === 0 &&
        normalizeRepoFullName(`${apiOwner}/${apiRepo}`) ===
          `${identity.owner}/${identity.repo}`
      )
    ) {
      return null;
    }
  }
  return { ...identity, number: parsed.data.number, host: html.hostname };
}

function trustedUrl(url: URL, hostname: string) {
  return (
    url.protocol === "https:" &&
    url.hostname === hostname &&
    !url.port &&
    !url.username &&
    !url.password
  );
}
