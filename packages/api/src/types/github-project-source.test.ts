import { describe, expect, it } from "vitest";
import { gitHubIssueMetadataOptionsPageSchema } from "./github-issue-metadata.ts";
import { GitHubIssueSyncState } from "./github-issue-sync.ts";
import { gitHubProjectSourcePageSchema } from "./github-project-source.ts";

describe("GitHub source continuation boundaries", () => {
  it("accepts old field-binding omission without manufacturing a binding", () => {
    const parsed = gitHubProjectSourcePageSchema.parse(fixture());
    expect(parsed).not.toHaveProperty("fieldBindings");
  });
  it("requires a real cursor for an incomplete source page", () => {
    expect(
      gitHubProjectSourcePageSchema.safeParse({ ...fixture(), hasMore: true })
        .success
    ).toBe(false);
    expect(
      gitHubProjectSourcePageSchema.safeParse({
        ...fixture(),
        hasMore: true,
        nextFieldId: "field-node",
      }).success
    ).toBe(true);
  });
  it("rejects a provider id passed off as a native field UUID", () => {
    expect(
      gitHubProjectSourcePageSchema.safeParse({
        ...fixture(),
        fieldBindings: { field: { customFieldId: "PVTF_node" } },
      }).success
    ).toBe(false);
  });
  it("does not accept unavailable options as a real empty continuation", () => {
    expect(
      gitHubIssueMetadataOptionsPageSchema.safeParse({
        available: false,
        items: [],
        nextPage: 2,
      }).success
    ).toBe(false);
    expect(
      gitHubIssueMetadataOptionsPageSchema.safeParse({
        available: false,
        items: [{ id: 1 }],
      }).success
    ).toBe(false);
    expect(
      gitHubIssueMetadataOptionsPageSchema.parse({
        available: false,
        items: [],
        reason: "permission_denied",
      }).available
    ).toBe(false);
  });
});
function fixture() {
  return {
    project: {
      host: "github.com",
      nodeId: "PVT_node",
      projectId: "019c5245-51fa-7667-8ab4-39c16242cd37",
      ownerId: "O_node",
      url: "https://github.com/orgs/closedloop-ai/projects/1",
      state: GitHubIssueSyncState.Current,
    },
    facts: {},
    fields: [],
    hasMore: false,
  };
}
