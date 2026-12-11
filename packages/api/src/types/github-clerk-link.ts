export const GITHUB_CLERK_LINK_PATH = "/connect/github/link" as const;

export const GITHUB_CLERK_OAUTH_SCOPES = [
  "repo",
  "read:user",
  "user:email",
] as const;

export const GitHubConnectErrorCode = {
  LinkRequired: "github_link_required",
} as const;
export type GitHubConnectErrorCode =
  (typeof GitHubConnectErrorCode)[keyof typeof GitHubConnectErrorCode];

export const GITHUB_RESUME_INSTALLATION_ID_PARAM = "resumeInstallationId";

export const GITHUB_CLERK_RELINK_ATTEMPTED_PARAM = "relink";

export const GitHubConnectReturnSegment = {
  Branches: "branches",
  Insights: "insights",
  Agents: "agents",
  Sessions: "sessions",
  Settings: "settings",
  Dashboard: "dashboard",
} as const;
export type GitHubConnectReturnSegment =
  (typeof GitHubConnectReturnSegment)[keyof typeof GitHubConnectReturnSegment];
