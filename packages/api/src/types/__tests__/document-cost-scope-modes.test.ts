import { describe, expect, it } from "vitest";
import { DocumentStatus } from "../document";
import { documentCostScopeSchema } from "../document-costs";

const PROJECT_ID = "0190a3b4-0000-7000-8000-000000000001";

// ISS-13833 and ISS-14615: each project-only mode stands beside `projectId`
// alone, because no other filter describes the population it prices.
describe("document cost scope project-only modes", () => {
  it.each([
    { allArtifactTypes: true },
    { branchesOnly: true },
    { projectListFilters: "mineOnly=true" },
  ])("admits %o beside projectId", (mode) => {
    expect(
      documentCostScopeSchema.safeParse({ ...mode, projectId: PROJECT_ID })
        .success
    ).toBe(true);
  });

  it.each([
    { allArtifactTypes: true },
    { branchesOnly: true },
    { projectListFilters: "mineOnly=true" },
  ])("refuses %o without projectId", (mode) => {
    expect(documentCostScopeSchema.safeParse(mode).success).toBe(false);
  });

  it.each([
    { allArtifactTypes: true },
    { branchesOnly: true },
    { projectListFilters: "mineOnly=true" },
  ])("refuses %o beside a document filter", (mode) => {
    expect(
      documentCostScopeSchema.safeParse({
        ...mode,
        projectId: PROJECT_ID,
        status: [DocumentStatus.Draft],
      }).success
    ).toBe(false);
  });

  it("refuses two project-only modes together", () => {
    expect(
      documentCostScopeSchema.safeParse({
        allArtifactTypes: true,
        projectListFilters: "mineOnly=true",
        projectId: PROJECT_ID,
      }).success
    ).toBe(false);
  });

  it("refuses an empty project list filter string", () => {
    expect(
      documentCostScopeSchema.safeParse({
        projectListFilters: "",
        projectId: PROJECT_ID,
      }).success
    ).toBe(false);
  });
});
