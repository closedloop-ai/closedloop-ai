import { describe, expect, it } from "vitest";
import { IssueStatus } from "./document.ts";
import {
  gitHubIssueStatusMappingsSchema,
  mappedProjectStatus,
} from "./github-issue-status-mapping.ts";

const rule = {
  repositoryId: "00000000-0000-4000-8000-000000000001",
  projectId: "00000000-0000-4000-8000-000000000002",
  fieldId: "PVTSSF_status",
  optionStatuses: {
    ready: IssueStatus.Todo,
    developing: IssueStatus.InProgress,
    reviewing: IssueStatus.InProgress,
  },
  outboundOptions: {
    [IssueStatus.Todo]: "ready",
    [IssueStatus.InProgress]: "developing",
  },
};
describe("explicit GitHub Project status authority", () => {
  it("allows several source values to map to one native status with an explicit outbound choice", () => {
    expect(gitHubIssueStatusMappingsSchema.parse([rule])[0]).toEqual(rule);
    expect(mappedProjectStatus(rule, "reviewing")).toBe(IssueStatus.InProgress);
  });
  it("rejects competing authorities for one repository", () => {
    expect(
      gitHubIssueStatusMappingsSchema.safeParse([
        rule,
        { ...rule, fieldId: "other" },
      ]).success
    ).toBe(false);
  });
  it("requires a valid outbound value for every mapped native status", () => {
    expect(
      gitHubIssueStatusMappingsSchema.safeParse([
        { ...rule, outboundOptions: {} },
      ]).success
    ).toBe(false);
    expect(
      gitHubIssueStatusMappingsSchema.safeParse([
        { ...rule, outboundOptions: { [IssueStatus.InProgress]: "ready" } },
      ]).success
    ).toBe(false);
  });
  it("rejects unknown native status values at the wire boundary", () => {
    expect(
      gitHubIssueStatusMappingsSchema.safeParse([
        { ...rule, optionStatuses: { ready: "FUTURE_NATIVE_STATUS" } },
      ]).success
    ).toBe(false);
  });
  it("leaves an unknown provider option unmapped instead of reading an object prototype", () => {
    expect(mappedProjectStatus(rule, "toString")).toBeUndefined();
    expect(mappedProjectStatus(rule, "new-provider-option")).toBeUndefined();
  });
});
