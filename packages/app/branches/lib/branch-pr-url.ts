const GITHUB_PR_PATH_RE = /^\/[^/]+\/[^/]+\/pull\/\d+(?:\/[^?#]*)?$/;

export function isGithubPrUrl(url: string | null | undefined): url is string {
  if (!url) {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return (
    parsed.protocol === "https:" &&
    parsed.hostname === "github.com" &&
    GITHUB_PR_PATH_RE.test(parsed.pathname)
  );
}
