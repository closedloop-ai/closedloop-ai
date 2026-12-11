import { describe, expect, it } from "vitest";
import {
  agentSessionDetailSelectForOrganization,
  agentSessionDetailSelectWithoutActivitySegmentsForOrganization,
  agentSessionListSelect,
  agentSessionListSelectForOrganization,
  SESSION_SOURCE_LINK_ORDER_BY,
} from "./records";

const ORGANIZATION_ID = "01a17ec0-0000-7000-8000-000000000001";

describe("session sourceLinks order (ISS-13180)", () => {
  it("orders by createdAt, then the unique id", () => {
    expect(SESSION_SOURCE_LINK_ORDER_BY).toEqual([
      { createdAt: "asc" },
      { id: "asc" },
    ]);
  });

  it.each([
    ["list", agentSessionListSelect.artifact.select.sourceLinks],
    [
      "org-scoped list",
      agentSessionListSelectForOrganization(ORGANIZATION_ID).artifact.select
        .sourceLinks,
    ],
    [
      "org-scoped detail",
      agentSessionDetailSelectForOrganization(ORGANIZATION_ID).artifact.select
        .sourceLinks,
    ],
    [
      "org-scoped detail without activity segments",
      agentSessionDetailSelectWithoutActivitySegmentsForOrganization(
        ORGANIZATION_ID
      ).artifact.select.sourceLinks,
    ],
  ])("the %s read carries the shared order", (_read, sourceLinks) => {
    expect(sourceLinks.orderBy).toBe(SESSION_SOURCE_LINK_ORDER_BY);
  });
});

describe("session branch-link PR detail select (ISS-11086)", () => {
  it("reads repositoryId, which tier-two branch admission requires", () => {
    const pullRequestDetails =
      agentSessionListSelect.artifact.select.sourceLinks.select.target.select
        .pullRequestDetails;
    expect(pullRequestDetails.select.repositoryId).toBe(true);
  });
});
