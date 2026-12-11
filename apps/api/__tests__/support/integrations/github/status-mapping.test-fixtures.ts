import { IssueStatus } from "@repo/api/src/types/document";
import { GitHubInstallationStatus } from "@repo/api/src/types/github";
import { GitHubIssueSyncState } from "@repo/api/src/types/github-issue-sync";

export const statusIds = {
  organization: "00000000-0000-4000-8000-000000000001",
  repository: "00000000-0000-4000-8000-000000000002",
  project: "00000000-0000-4000-8000-000000000003",
  artifact: "00000000-0000-4000-8000-000000000004",
  mirror: "00000000-0000-4000-8000-000000000005",
  user: "00000000-0000-4000-8000-000000000006",
  foreignOrganization: "00000000-0000-4000-8000-000000000007",
};
export function statusRule() {
  return {
    repositoryId: statusIds.repository,
    projectId: statusIds.project,
    fieldId: "field-status",
    optionStatuses: {
      ready: IssueStatus.Todo,
      active: IssueStatus.InProgress,
      done: IssueStatus.Done,
    },
    outboundOptions: {
      [IssueStatus.Todo]: "ready",
      [IssueStatus.InProgress]: "active",
      [IssueStatus.Done]: "done",
    },
  };
}
export function statusMirror() {
  return {
    id: statusIds.mirror,
    organizationId: statusIds.organization,
    artifactId: statusIds.artifact,
    repositoryId: statusIds.repository,
    sourceAccessLostAt: null as Date | null,
    state: GitHubIssueSyncState.Current,
    source: { state: "open" },
    confirmed: { status: IssueStatus.Backlog as IssueStatus },
    statusMappingBase: {},
    conflict: null,
    artifact: { status: IssueStatus.Backlog as IssueStatus },
    projects: [{ projectId: statusIds.project }],
    projectsComplete: true,
    repository: {
      removedAt: null,
      installation: {
        organizationId: statusIds.organization,
        status: GitHubInstallationStatus.Active,
      },
    },
    organization: {
      githubIssueSyncConfig: { enabled: true, statusMappings: [statusRule()] },
    },
  };
}
