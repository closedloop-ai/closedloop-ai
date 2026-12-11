import "server-only";

import type { Octokit } from "@octokit/rest";
import { toGitHubProviderFailure } from "./provider-error-classification";
import {
  type GitHubProviderResult,
  GitHubProviderResultStatus,
} from "./provider-result";

export type GitHubChangedFile = {
  filename: string;
  previousFilename?: string;
  status: string;
  additions: number;
  deletions: number;
  changes: number;
  patch?: string;
};

export const GITHUB_COMPARE_FILE_LIMIT = 300;

export type GitHubComparedFiles = {
  files: GitHubChangedFile[];
  capped: boolean;
  mergeBaseSha?: string;
};

type CompareCommitFile = {
  filename: string;
  previous_filename?: string;
  status: string;
  additions: number;
  deletions: number;
  changes: number;
  patch?: string;
};

export async function compareBranchFileChangesWithProviderResult(
  octokit: Octokit,
  owner: string,
  repo: string,
  base: string,
  head: string
): Promise<GitHubProviderResult<GitHubComparedFiles>> {
  try {
    const response = await octokit.rest.repos.compareCommitsWithBasehead({
      owner,
      repo,
      basehead: `${base}...${head}`,
      per_page: 100,
    });
    const responseData = response.data as {
      files?: CompareCommitFile[];
      merge_base_commit?: { sha?: string };
    };
    const files: GitHubChangedFile[] = [];
    for (const file of responseData.files ?? []) {
      const changedFile: GitHubChangedFile = {
        filename: file.filename,
        status: file.status,
        additions: file.additions,
        deletions: file.deletions,
        changes: file.changes,
      };
      if (file.previous_filename) {
        changedFile.previousFilename = file.previous_filename;
      }
      if (file.patch) {
        changedFile.patch = file.patch;
      }
      files.push(changedFile);
    }

    const mergeBaseSha = responseData.merge_base_commit?.sha;
    return {
      status: GitHubProviderResultStatus.Success,
      value: {
        files,
        capped: files.length >= GITHUB_COMPARE_FILE_LIMIT,
        ...(mergeBaseSha ? { mergeBaseSha } : {}),
      },
    };
  } catch (error) {
    return toGitHubProviderFailure(error);
  }
}
