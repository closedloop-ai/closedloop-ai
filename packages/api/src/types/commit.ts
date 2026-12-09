export const CommitProvenanceSource = {
  DesktopSync: "desktop_sync",
  PushWebhook: "push_webhook",
  GitHubApi: "github_api",
} as const;
export type CommitProvenanceSource =
  (typeof CommitProvenanceSource)[keyof typeof CommitProvenanceSource];

export const AUTHORITATIVE_COMMIT_SOURCES: ReadonlySet<string> = new Set([
  CommitProvenanceSource.PushWebhook,
  CommitProvenanceSource.GitHubApi,
]);

export function isAuthoritativeCommitSource(source: string): boolean {
  return AUTHORITATIVE_COMMIT_SOURCES.has(source);
}
