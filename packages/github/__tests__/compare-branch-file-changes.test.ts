import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/observability/log", () => ({
  log: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

import type { Octokit } from "@octokit/rest";
import {
  compareBranchFileChangesWithProviderResult,
  GITHUB_COMPARE_FILE_LIMIT,
  GitHubProviderResultStatus,
} from "../index";

const mockCompareCommitsWithBasehead = vi.fn();
const mockPaginate = vi.fn();

const octokit = {
  paginate: mockPaginate,
  rest: {
    repos: {
      compareCommitsWithBasehead: mockCompareCommitsWithBasehead,
    },
  },
} as unknown as Octokit;

function comparePage(fileCount: number) {
  return {
    data: {
      files: Array.from({ length: fileCount }, (_, index) => ({
        filename: `src/file-${index + 1}.ts`,
        previous_filename: undefined,
        status: "modified",
        additions: 1,
        deletions: 0,
        changes: 1,
        patch: `@@ file ${index + 1}`,
      })),
    },
  };
}

async function compare() {
  return await compareBranchFileChangesWithProviderResult(
    octokit,
    "acme",
    "repo",
    "main",
    "head-sha"
  );
}

describe("compareBranchFileChangesWithProviderResult", () => {
  beforeEach(() => {
    mockCompareCommitsWithBasehead.mockReset();
    mockPaginate.mockReset();
  });

  it("reports a full 300-file response as capped, because the provider cannot say otherwise", async () => {
    mockCompareCommitsWithBasehead.mockResolvedValue(
      comparePage(GITHUB_COMPARE_FILE_LIMIT)
    );

    const result = await compare();

    expect(result.status).toBe(GitHubProviderResultStatus.Success);
    if (result.status !== GitHubProviderResultStatus.Success) {
      return;
    }
    expect(result.value.capped).toBe(true);
    expect(result.value.files).toHaveLength(GITHUB_COMPARE_FILE_LIMIT);
  });

  it("reports a short response as complete, so the conservative rule does not swallow ordinary branches", async () => {
    mockCompareCommitsWithBasehead.mockResolvedValue(
      comparePage(GITHUB_COMPARE_FILE_LIMIT - 1)
    );

    const result = await compare();

    expect(result.status).toBe(GitHubProviderResultStatus.Success);
    if (result.status !== GitHubProviderResultStatus.Success) {
      return;
    }
    expect(result.value.capped).toBe(false);
    expect(result.value.files).toHaveLength(GITHUB_COMPARE_FILE_LIMIT - 1);
  });

  it("issues ONE request and never pages for files that cannot be there", async () => {
    mockCompareCommitsWithBasehead.mockResolvedValue(comparePage(2));

    await compare();

    expect(mockCompareCommitsWithBasehead).toHaveBeenCalledTimes(1);
    expect(mockCompareCommitsWithBasehead).toHaveBeenCalledWith({
      owner: "acme",
      repo: "repo",
      basehead: "main...head-sha",
      per_page: 100,
    });
    expect(mockPaginate).not.toHaveBeenCalled();
  });

  it("surfaces the merge base the diff was actually computed from", async () => {
    mockCompareCommitsWithBasehead.mockResolvedValue({
      data: {
        ...comparePage(2).data,
        merge_base_commit: { sha: "abc1230000000000000000000000000000000000" },
      },
    });

    const result = await compare();

    expect(result.status).toBe(GitHubProviderResultStatus.Success);
    if (result.status !== GitHubProviderResultStatus.Success) {
      return;
    }
    expect(result.value.mergeBaseSha).toBe(
      "abc1230000000000000000000000000000000000"
    );
  });

  it("omits the merge base when the provider withheld it", async () => {
    mockCompareCommitsWithBasehead.mockResolvedValue(comparePage(1));

    const result = await compare();

    expect(result.status).toBe(GitHubProviderResultStatus.Success);
    if (result.status !== GitHubProviderResultStatus.Success) {
      return;
    }
    expect(result.value.mergeBaseSha).toBeUndefined();
  });

  it("carries rename and patch metadata through unchanged", async () => {
    mockCompareCommitsWithBasehead.mockResolvedValue({
      data: {
        files: [
          {
            filename: "src/renamed.ts",
            previous_filename: "src/original.ts",
            status: "renamed",
            additions: 3,
            deletions: 4,
            changes: 7,
            patch: "@@ renamed",
          },
        ],
      },
    });

    const result = await compare();

    expect(result.status).toBe(GitHubProviderResultStatus.Success);
    if (result.status !== GitHubProviderResultStatus.Success) {
      return;
    }
    expect(result.value.files[0]).toEqual({
      filename: "src/renamed.ts",
      previousFilename: "src/original.ts",
      status: "renamed",
      additions: 3,
      deletions: 4,
      changes: 7,
      patch: "@@ renamed",
    });
  });

  it("treats a comparison with no files as complete and empty, never capped", async () => {
    mockCompareCommitsWithBasehead.mockResolvedValue({ data: {} });

    const result = await compare();

    expect(result.status).toBe(GitHubProviderResultStatus.Success);
    if (result.status !== GitHubProviderResultStatus.Success) {
      return;
    }
    expect(result.value.files).toEqual([]);
    expect(result.value.capped).toBe(false);
  });
});
