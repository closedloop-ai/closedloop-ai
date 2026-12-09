import { createGitHubIssueReconcileCronHandler } from "./handler";

export const maxDuration = 300;

export const GET = createGitHubIssueReconcileCronHandler();
