import { setGitHubIssueSyncRuntime } from "./schedule";
import { githubIssueSyncService } from "./service";
import { githubIssueSyncWorker } from "./worker";

export function registerGitHubIssueSyncRuntime(): void {
  setGitHubIssueSyncRuntime({
    drain: (organizationId) => githubIssueSyncWorker.run(organizationId),
    enrollRepositories: (organizationId) =>
      githubIssueSyncService.enrollRepositories(organizationId),
  });
}
