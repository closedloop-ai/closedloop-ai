import { describe, expect, it } from "vitest";
import {
  documentDetailSlugFromPath,
  ISSUES_SECTION,
  isIssueDocumentSlug,
  issueDetailPathInIssuesSection,
} from "../issues-v2-navigation";

describe("isIssueDocumentSlug (ISS-13436)", () => {
  it("is true for an issue's slug, including the legacy FEA prefix", () => {
    expect(isIssueDocumentSlug("ISS-81")).toBe(true);
    expect(isIssueDocumentSlug("FEA-81")).toBe(true);
  });

  it("is false for any other document, an unknown prefix or no slug", () => {
    expect(isIssueDocumentSlug("PRD-799")).toBe(false);
    expect(isIssueDocumentSlug("DOC-12")).toBe(false);
    expect(isIssueDocumentSlug("XYZ-1")).toBe(false);
    expect(isIssueDocumentSlug(null)).toBe(false);
    expect(isIssueDocumentSlug(undefined)).toBe(false);
  });
});

describe("issueDetailPathInIssuesSection (ISS-13436)", () => {
  it("moves an issue's detail under the Issues section, keeping the org and the rest", () => {
    expect(issueDetailPathInIssuesSection("/acme/documents/ISS-81")).toBe(
      `/acme${ISSUES_SECTION.path}/ISS-81`
    );
    expect(
      issueDetailPathInIssuesSection("/acme/documents/ISS-81/history")
    ).toBe(`/acme${ISSUES_SECTION.path}/ISS-81/history`);
  });

  it("leaves another document's detail and every other path unchanged", () => {
    expect(issueDetailPathInIssuesSection("/acme/documents/PRD-799")).toBe(
      "/acme/documents/PRD-799"
    );
    expect(issueDetailPathInIssuesSection("/acme/documents")).toBe(
      "/acme/documents"
    );
    expect(issueDetailPathInIssuesSection("/acme/sessions/abc")).toBe(
      "/acme/sessions/abc"
    );
  });

  it("names the Issues list as the section", () => {
    expect(ISSUES_SECTION).toEqual({ label: "Issues", path: "/issues" });
  });
});

describe("documentDetailSlugFromPath (ISS-13436)", () => {
  it("is the slug a document detail path names, with or without a tail", () => {
    expect(documentDetailSlugFromPath("/acme/documents/ISS-81")).toBe("ISS-81");
    expect(documentDetailSlugFromPath("/acme/documents/PRD-799/history")).toBe(
      "PRD-799"
    );
  });

  it("is null for the list and for any other page", () => {
    expect(documentDetailSlugFromPath("/acme/documents")).toBeNull();
    expect(documentDetailSlugFromPath("/acme/documents/")).toBeNull();
    expect(documentDetailSlugFromPath("/acme/issues")).toBeNull();
  });
});
