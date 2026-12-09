import type { Octokit } from "@octokit/rest";

export type GitHubPageBounds = {
  pageSize: number;
  startPage?: number;
  maxPages: number;
  limit?: number;
  verifyStable?: boolean;
};

export type GitHubPageRead<T> = {
  items: T[];
  complete: boolean;
  shifted?: true;
};

export function readPullRequestIssueCommentPages(
  octokit: Octokit,
  owner: string,
  repo: string,
  pullNumber: number,
  bounds: GitHubPageBounds
) {
  return readPages(async (page, perPage) => {
    const { data } = await octokit.issues.listComments({
      owner,
      repo,
      issue_number: pullNumber,
      per_page: perPage,
      page,
    });
    return data;
  }, bounds);
}

export function readPullRequestReviewCommentPages(
  octokit: Octokit,
  owner: string,
  repo: string,
  pullNumber: number,
  bounds: GitHubPageBounds
) {
  return readPages(async (page, perPage) => {
    const { data } = await octokit.pulls.listReviewComments({
      owner,
      repo,
      pull_number: pullNumber,
      per_page: perPage,
      page,
    });
    return data;
  }, bounds);
}

export function readPullRequestReviewPages(
  octokit: Octokit,
  owner: string,
  repo: string,
  pullNumber: number,
  bounds: GitHubPageBounds
) {
  return readPages(async (page, perPage) => {
    const { data } = await octokit.pulls.listReviews({
      owner,
      repo,
      pull_number: pullNumber,
      per_page: perPage,
      page,
    });
    return data;
  }, bounds);
}

async function readPages<T extends { id: number }>(
  readPage: (page: number, perPage: number) => Promise<T[]>,
  { pageSize, startPage = 1, maxPages, limit, verifyStable }: GitHubPageBounds
): Promise<GitHubPageRead<T>> {
  const items: T[] = [];
  const pageIds: number[][] = [];
  for (let page = startPage; page < startPage + maxPages; page++) {
    const rows = await readPage(page, pageSize);
    items.push(...rows);
    pageIds.push(rows.map((row) => row.id));
    if (rows.length < pageSize) {
      if (
        verifyStable &&
        !(await earlierPagesUnchanged(readPage, pageSize, pageIds, startPage))
      ) {
        return { items, complete: false, shifted: true };
      }
      return truncateToLimit(items, true, limit);
    }
    if (limit !== undefined && items.length >= limit) {
      break;
    }
  }
  return truncateToLimit(items, false, limit);
}

function truncateToLimit<T>(
  items: T[],
  complete: boolean,
  limit: number | undefined
): GitHubPageRead<T> {
  if (limit === undefined || items.length <= limit) {
    return { items, complete };
  }
  return { items: items.slice(0, limit), complete: false };
}

async function earlierPagesUnchanged<T extends { id: number }>(
  readPage: (page: number, perPage: number) => Promise<T[]>,
  pageSize: number,
  pageIds: readonly number[][],
  startPage: number
): Promise<boolean> {
  for (let index = 0; index < pageIds.length - 1; index++) {
    const rows = await readPage(index + startPage, pageSize);
    const before = pageIds[index] ?? [];
    if (
      rows.length !== before.length ||
      rows.some((row, position) => row.id !== before[position])
    ) {
      return false;
    }
  }
  return true;
}
