export const GitHubConnectIpcChannel = {
  Open: "desktop:open-github-connect",
} as const;

export type GitHubConnectIpcChannel =
  (typeof GitHubConnectIpcChannel)[keyof typeof GitHubConnectIpcChannel];
