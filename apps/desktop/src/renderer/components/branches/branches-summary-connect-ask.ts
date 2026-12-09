import type { GitHubConnectAction } from "@repo/app/github/lib/github-connect-action";
import type { GitHubConnectTarget } from "@repo/app/github/lib/github-connect-target";

export function branchesSummaryConnectAsk({
  connectAction,
  connectTarget,
}: {
  connectAction: GitHubConnectAction | null;
  connectTarget: GitHubConnectTarget;
}): GitHubConnectTarget | undefined {
  if (!connectAction) {
    return;
  }
  return connectTarget;
}
