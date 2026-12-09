import type { GitHubConnectAction } from "./github-connect-action";

export type GitHubConnectTarget = {
  action: GitHubConnectAction;
} & (
  | { href: string; onConnect?: never }
  | { onConnect: () => void | Promise<void>; href?: never }
);
