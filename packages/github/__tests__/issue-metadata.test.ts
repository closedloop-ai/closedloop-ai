import type { Octokit } from "@octokit/rest";
import { GitHubIssueMetadataOptionsLane } from "@repo/api/src/types/github-issue-sync";
import { describe, expect, it, vi } from "vitest";
import {
  readIssueMetadataCapabilities,
  readIssueMetadataOptionsPage,
  updateRepositoryIssueLabel,
} from "../issue-metadata";
import { GitHubProviderResultStatus } from "../provider-result";

const target = { owner: "closedloop-ai", repo: "closedloop-ai" };
const actualLabel = {
  id: 11_638_829_394,
  node_id: "LA_kwDOQ4gDpM8AAAACtbpxUg",
  name: "urgent",
  color: "B60205",
  description: "Urgent product correctness or reliability issue",
};

describe("repository-scoped metadata provider", () => {
  it("retains actual 64-bit-safe label identity and repository color values", async () => {
    const listLabelsForRepo = vi
      .fn()
      .mockResolvedValue({ data: [actualLabel], headers: {} });
    const result = await readIssueMetadataOptionsPage(
      { issues: { listLabelsForRepo } } as unknown as Octokit,
      target,
      GitHubIssueMetadataOptionsLane.Labels
    );
    expect(result).toMatchObject({
      status: GitHubProviderResultStatus.Success,
      value: { nodes: [{ id: 11_638_829_394, color: "b60205" }] },
    });
    expect(listLabelsForRepo).toHaveBeenCalledWith({
      ...target,
      per_page: 100,
      page: 1,
    });
  });
  it("uses provider pagination headers instead of mistaking a full page for completion", async () => {
    const listMilestones = vi.fn().mockResolvedValue({
      data: [{ id: 1, number: 5, title: "Release", due_on: null }],
      headers: { link: '<https://api.github.com/page=3>; rel="next"' },
    });
    expect(
      await readIssueMetadataOptionsPage(
        { issues: { listMilestones } } as unknown as Octokit,
        target,
        GitHubIssueMetadataOptionsLane.Milestones,
        2
      )
    ).toMatchObject({ value: { nextPage: 3, nodes: [{ due_on: null }] } });
    expect(listMilestones).toHaveBeenCalledWith({
      ...target,
      state: "all",
      per_page: 100,
      page: 2,
    });
  });
  it("reads issue type choices from the repository owner's organization", async () => {
    const request = vi.fn().mockResolvedValue({
      data: [{ id: 12, name: "Bug", description: null, color: "RED" }],
      headers: {},
    });
    expect(
      await readIssueMetadataOptionsPage(
        { request } as unknown as Octokit,
        target,
        GitHubIssueMetadataOptionsLane.IssueTypes
      )
    ).toMatchObject({ value: { nodes: [{ name: "Bug" }] } });
    expect(request).toHaveBeenCalledWith("GET /orgs/{org}/issue-types", {
      org: target.owner,
      per_page: 100,
      page: 1,
    });
  });
  it("updates one resolved label name in exactly the selected repository", async () => {
    const updateLabel = vi.fn().mockResolvedValue({
      data: {
        ...actualLabel,
        name: "priority",
        color: "ff0000",
        description: "",
      },
    });
    const result = await updateRepositoryIssueLabel(
      { issues: { updateLabel } } as unknown as Octokit,
      target,
      "urgent",
      { name: "priority", color: "ff0000", description: "" }
    );
    expect(result.status).toBe(GitHubProviderResultStatus.Success);
    expect(updateLabel).toHaveBeenCalledWith({
      ...target,
      name: "urgent",
      new_name: "priority",
      color: "ff0000",
      description: "",
    });
  });
  it("rejects an invalid color without sending a label mutation", async () => {
    const updateLabel = vi.fn();
    expect(
      await updateRepositoryIssueLabel(
        { issues: { updateLabel } } as unknown as Octokit,
        target,
        "urgent",
        { name: "urgent", color: "bad-color" }
      )
    ).toEqual({ status: GitHubProviderResultStatus.ProviderUnavailable });
    expect(updateLabel).not.toHaveBeenCalled();
  });
  it("returns permission failure without inventing empty metadata choices", async () => {
    const listMilestones = vi.fn().mockRejectedValue({ status: 403 });
    expect(
      await readIssueMetadataOptionsPage(
        { issues: { listMilestones } } as unknown as Octokit,
        target,
        GitHubIssueMetadataOptionsLane.Milestones
      )
    ).toEqual({
      status: GitHubProviderResultStatus.ProviderPermissionFiltered,
    });
  });
  it("separates readable issue content from repository metadata write permission", async () => {
    const graphql = vi.fn().mockResolvedValue({
      node: {
        viewerCanUpdateMetadata: true,
        repository: { viewerPermission: "TRIAGE" },
      },
      mutationType: { fields: [{ name: "addRelatesTo" }] },
      duplicateReason: { enumValues: [{ name: "DUPLICATE" }] },
    });
    expect(
      await readIssueMetadataCapabilities(
        { graphql } as unknown as Octokit,
        "I1"
      )
    ).toMatchObject({
      value: {
        canManageMetadata: false,
        canManageRelationships: true,
        mutations: ["addRelatesTo"],
        supportsDuplicateReason: true,
      },
    });
  });
  it("treats unavailable capability evidence as unavailable rather than writable", async () => {
    const graphql = vi.fn().mockResolvedValue({ node: null });
    expect(
      await readIssueMetadataCapabilities(
        { graphql } as unknown as Octokit,
        "I1"
      )
    ).toEqual({ status: GitHubProviderResultStatus.ProviderUnavailable });
  });
});
