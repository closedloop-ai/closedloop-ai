import type { SessionPR } from "@repo/api/src/types/agent-session";
import { toGitHubRepoPath } from "@repo/app/agents/lib/session-repository-label";

const PULL_REQUEST_NUMBER_REGEX = /^[1-9]\d*$/;
const TITLE_CASE_WORD_REGEX = /\b\w/g;

export function getPullRequestHref(
  pr: SessionPR,
  repositoryFullName: string | null
): string | null {
  const repo = toGitHubRepoPath(repositoryFullName);
  const prNumber = normalizePullRequestNumber(pr.num);
  if (!(repo && prNumber)) {
    return null;
  }
  return `https://github.com/${repo}/pull/${prNumber}`;
}

function normalizePullRequestNumber(value: number | string): string | null {
  const raw = String(value).trim();
  return PULL_REQUEST_NUMBER_REGEX.test(raw) ? raw : null;
}

export function toTitleCase(value: string): string {
  return value.replace(
    TITLE_CASE_WORD_REGEX,
    (word) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`
  );
}

export function pullRequestSubject(pr: SessionPR): string {
  const subject = pr.title?.trim() ?? "";
  return subject === `PR #${pr.num}` ? "" : subject;
}
