import {
  ArtifactType,
  LinkDirection,
  LinkType,
} from "@repo/api/src/types/artifact";
import { BranchStatus } from "@repo/api/src/types/branch";
import { IssueStatus } from "@repo/api/src/types/document";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/app/artifact-links/produces-link-admission", () => ({
  refuseProducesLinkCycle: vi.fn(async () => null),
  refuseProducesLinkDepth: vi.fn(async () => null),
}));

const mocks = vi.hoisted(() => ({
  linkFindMany: vi.fn(),
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  findByIds: vi.fn(),
  readBranchEndpointMeasurements: vi.fn(),
  warn: vi.fn(),
}));

vi.mock("@repo/database", () => ({
  withDb: mocks.withDb,
  Prisma: { DbNull: Symbol("DbNull") },
}));

vi.mock("@repo/observability/log", () => ({
  log: { warn: mocks.warn, info: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock("@/app/branches/branch-product-eligibility-service", () => ({
  branchProductEligibilityService: { findByIds: mocks.findByIds },
}));

vi.mock("@/app/branches/branch-endpoint-measurements", () => ({
  readBranchEndpointMeasurements: mocks.readBranchEndpointMeasurements,
}));

import { windowForCursor } from "../resolved-page";
import { artifactLinksService } from "../service";

const ORG = "org-1";
const ISSUE_ID = "issue-1";
const BRANCH_ID = "branch-1";
const SEEDED_AT = new Date("2026-08-01T00:00:00.000Z");

describe("findResolvedLinksPage — branch measurements fail open (ISS-13609)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.findByIds.mockResolvedValue(new Map());
    mocks.linkFindMany.mockResolvedValue([linkRow()]);
    const db = { artifactLink: { findMany: mocks.linkFindMany } };
    mocks.withDb.mockImplementation((cb: (client: typeof db) => unknown) =>
      cb(db)
    );
  });

  it("returns the page without measurements when the measurement read fails", async () => {
    mocks.readBranchEndpointMeasurements.mockRejectedValue(
      new Error("statement timeout")
    );

    const page = await readPage();

    expect(mocks.readBranchEndpointMeasurements).toHaveBeenCalledWith(
      ORG,
      [
        expect.objectContaining({
          id: BRANCH_ID,
          branch: expect.objectContaining({ branchName: "feat/one" }),
        }),
      ],
      expect.any(Function)
    );
    expect(page.items).toHaveLength(1);
    expect(page.items[0]?.target.branch?.branchName).toBe("feat/one");
    expect(page.items[0]?.target.branch).not.toHaveProperty("measurements");
    expect(mocks.warn).toHaveBeenCalledWith("telemetry.enrichment_failed", {
      enrichmentKind: "branch_endpoint_measurements",
      errorClass: "Error",
      requestedBranchCount: 1,
    });
  });

  it("serves the measurements when the read succeeds", async () => {
    const measurements = {
      pullRequest: null,
      checksStatus: null,
      checksPassed: null,
      checksTotal: null,
      additions: 3,
      deletions: 1,
    };
    mocks.readBranchEndpointMeasurements.mockResolvedValue(
      new Map([[BRANCH_ID, measurements]])
    );

    const page = await readPage();

    expect(page.items[0]?.target.branch?.measurements).toEqual(measurements);
    expect(mocks.warn).not.toHaveBeenCalled();
  });
});

async function readPage() {
  return await artifactLinksService.findResolvedLinksPage(
    ORG,
    ISSUE_ID,
    LinkDirection.Both,
    windowForCursor(),
    undefined,
    { branchMeasurements: true }
  );
}

function artifactRow(
  id: string,
  type: ArtifactType,
  status: string,
  branch: Record<string, unknown> | null
): Record<string, unknown> {
  return {
    id,
    organizationId: ORG,
    projectId: "project-1",
    type,
    subtype: null,
    name: id,
    slug: id.toUpperCase(),
    status,
    priority: null,
    assigneeId: null,
    assignee: null,
    createdById: "user-1",
    dueDate: null,
    externalUrl: null,
    createdAt: SEEDED_AT,
    updatedAt: SEEDED_AT,
    branch,
  };
}

function linkRow() {
  return {
    id: "link-1",
    organizationId: ORG,
    sourceId: ISSUE_ID,
    targetId: BRANCH_ID,
    linkType: LinkType.RelatesTo,
    metadata: null,
    createdAt: SEEDED_AT,
    source: artifactRow(
      ISSUE_ID,
      ArtifactType.Document,
      IssueStatus.Todo,
      null
    ),
    target: artifactRow(BRANCH_ID, ArtifactType.Branch, BranchStatus.Open, {
      branchName: "feat/one",
      baseBranch: "main",
      headSha: null,
      checksStatus: null,
      currentPullRequestDetail: null,
    }),
  };
}
