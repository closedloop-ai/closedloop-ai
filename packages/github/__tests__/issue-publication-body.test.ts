import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  isProjectPublicationMarker,
  issuePublicationMarker,
  projectPublicationMarker,
  readIssuePublicationMarkers,
  stripIssuePublicationFooter,
} from "../issue-publication-body";

describe("issue publication footer", () => {
  const marker = "<!-- closedloop-issue:org:issue -->";
  it("removes only the matching trailing metadata and preserves authored markdown", () => {
    const body = "## Issue\n\n- [ ] task\n\n[reference](https://github.com)";
    expect(
      stripIssuePublicationFooter(
        `${body}\n\n[View in ClosedLoop](https://app.closedloop.ai/org/issues/ISS-1)\n${marker}`,
        marker
      )
    ).toBe(body);
  });
  it("retains a different issue marker, user content after a marker, or a malformed footer", () => {
    for (const body of [
      `Body\n${marker}`,
      "Body\n\n[View in ClosedLoop](https://app.closedloop.ai)\n<!-- closedloop-issue:other -->",
      `Body\n\n[View in ClosedLoop](https://app.closedloop.ai)\n${marker}\nNew content`,
    ]) {
      expect(stripIssuePublicationFooter(body, marker)).toBe(body);
    }
  });
});

describe("issue publication marker", () => {
  it("writes the published footer marker format", () => {
    expect(issuePublicationMarker("org", "issue")).toBe(
      "<!-- closedloop-issue:org:issue -->"
    );
  });
  it("reads back every marker it writes, in body order", () => {
    const body = `Body\n${issuePublicationMarker("org-a", "issue-1")}\ntext ${issuePublicationMarker("org-b", "issue-2")}`;
    expect(readIssuePublicationMarkers(body)).toEqual([
      { organizationId: "org-a", artifactId: "issue-1" },
      { organizationId: "org-b", artifactId: "issue-2" },
    ]);
  });
  it("reads nothing from an absent or marker-free body", () => {
    expect(readIssuePublicationMarkers(null)).toEqual([]);
    expect(
      readIssuePublicationMarkers("<!-- closedloop-issue:org -->")
    ).toEqual([]);
  });
  it("strips the footer built with its own marker", () => {
    const marker = issuePublicationMarker("org", "issue");
    expect(
      stripIssuePublicationFooter(
        `Body\n\n[View in ClosedLoop](https://app.closedloop.ai/x)\n${marker}`,
        marker
      )
    ).toBe("Body");
  });
});

describe("project publication marker", () => {
  it("hashes the organization and operation key", () => {
    expect(projectPublicationMarker("org", "op")).toBe(
      `closedloop-${createHash("sha256").update("org:op").digest("hex")}`
    );
  });
  it("recognises only exact markers it builds", () => {
    const marker = projectPublicationMarker("org", "op");
    expect(isProjectPublicationMarker(marker)).toBe(true);
    for (const value of [`${marker} `, "closedloop-abc", `x${marker}`]) {
      expect(isProjectPublicationMarker(value)).toBe(false);
    }
  });
});
