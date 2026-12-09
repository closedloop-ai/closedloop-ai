import {
  ArtifactType,
  LinkDirection,
  LinkType,
} from "@repo/api/src/types/artifact";
import { IssueStatus } from "@repo/api/src/types/document";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sourceVisibleArtifactWhere } from "@/lib/github/source-access";

vi.mock("@/app/artifact-links/produces-link-admission", () => ({
  refuseProducesLinkCycle: vi.fn(async () => null),
  refuseProducesLinkDepth: vi.fn(async () => null),
}));

const mocks = vi.hoisted(() => ({
  linkFindMany: vi.fn(),
  artifactFindMany: vi.fn(),
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  findByIds: vi.fn(),
  matchingGitHubPullRequestUrl: vi.fn(),
  warn: vi.fn(),
}));

vi.mock("@/lib/attribution-evidence-policy-feature", () => ({
  isAttributionEvidenceEnabledForOrganization: vi.fn(async () => false),
}));
vi.mock("@repo/database", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@repo/database")>()),
  withDb: mocks.withDb,
  Prisma: { DbNull: Symbol("DbNull") },
}));

vi.mock("@repo/observability/log", () => ({
  log: { warn: mocks.warn, info: vi.fn(), error: vi.fn() },
}));

vi.mock("@/app/branches/branch-product-eligibility-service", () => ({
  branchProductEligibilityService: { findByIds: mocks.findByIds },
}));

vi.mock("@/app/branches/branch-provider-fallback-service", () => ({
  matchingGitHubPullRequestUrl: mocks.matchingGitHubPullRequestUrl,
}));

import { EmissionRollupCause } from "@/lib/observability/fixed-window-emission-throttle";
import {
  ENDPOINT_ID_CHUNK_SIZE,
  hydrateLinksWithEndpoints,
} from "../link-projections";
import {
  OVERSIZE_LINK_TREE_LINK_COUNT,
  OVERSIZE_LINK_TREE_MAX_PER_WINDOW,
  oversizeLinkTreeThrottle,
} from "../link-tree-oversize-log";
import { ARTIFACT_LINK_PAGE_SIZE, windowForCursor } from "../resolved-page";
import { artifactLinksService } from "../service";

const ORG = "org-1";
const ROOT = "root-artifact";
const HUB = "hub-artifact";

function makeLinkRow(id: string, sourceId: string, targetId: string) {
  return {
    id,
    organizationId: ORG,
    sourceId,
    targetId,
    linkType: LinkType.Produces,
    metadata: null,
    createdAt: new Date("2026-09-01T00:00:00.000Z"),
  };
}

function makeArtifactRow(id: string): Record<string, unknown> {
  return {
    id,
    organizationId: ORG,
    projectId: "project-1",
    type: ArtifactType.Document,
    subtype: null,
    name: `Artifact ${id}`,
    slug: id,
    status: IssueStatus.InProgress,
    priority: null,
    assigneeId: null,
    assignee: null,
    createdById: null,
    dueDate: null,
    externalUrl: null,
    createdAt: new Date("2026-09-01T00:00:00.000Z"),
    updatedAt: new Date("2026-09-01T00:00:00.000Z"),
    branch: null,
  };
}

function mockGraph(
  levels: ReturnType<typeof makeLinkRow>[][],
  withheldEndpointIds: ReadonlySet<string> = new Set()
) {
  let level = 0;
  mocks.linkFindMany.mockImplementation(() =>
    Promise.resolve(levels[level++] ?? [])
  );
  mocks.artifactFindMany.mockImplementation(
    (args: { where: { id: { in: string[] } } }) =>
      Promise.resolve(
        args.where.id.in
          .filter((id) => !withheldEndpointIds.has(id))
          .map(makeArtifactRow)
      )
  );
}

describe("findResolvedLinkTreePage — allocation bounds (ISS-10041)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    oversizeLinkTreeThrottle.clear();
    mocks.findByIds.mockResolvedValue(new Map());
    mocks.matchingGitHubPullRequestUrl.mockReturnValue(null);
    const db = {
      artifactLink: { findMany: mocks.linkFindMany },
      artifactLinkTreePage: {
        createMany: vi.fn().mockResolvedValue({ count: 1 }),
        findFirst: vi.fn().mockResolvedValue(null),
      },
      artifact: { findMany: mocks.artifactFindMany },
    };
    mocks.withDb.mockImplementation((cb: (client: typeof db) => unknown) =>
      cb(db)
    );
  });

  it("materialises a hub endpoint once however many links name it", async () => {
    const spokes = Array.from({ length: 50 }, (_, i) => `spoke-${i}`);
    mockGraph([
      spokes.map((spoke, i) => makeLinkRow(`l-${i}`, ROOT, spoke)),
      spokes.map((spoke, i) => makeLinkRow(`h-${i}`, spoke, HUB)),
    ]);

    const { items: links } =
      await artifactLinksService.findResolvedLinkTreePage(
        ORG,
        ROOT,
        LinkDirection.Both,
        10,
        windowForCursor()
      );

    expect(links).toHaveLength(100);
    expect(links.filter((l) => l.target.id === HUB)).toHaveLength(50);
    expect(links.at(-1)?.target.name).toBe(`Artifact ${HUB}`);

    const requestedIds = mocks.artifactFindMany.mock.calls.flatMap(
      (call) => (call[0] as { where: { id: { in: string[] } } }).where.id.in
    );
    expect(requestedIds).toHaveLength(52);
    expect(new Set(requestedIds).size).toBe(52);
  });

  it("keeps the org predicate on the endpoint read", async () => {
    mockGraph([[makeLinkRow("l-1", ROOT, HUB)]]);

    await artifactLinksService.findResolvedLinkTreePage(
      ORG,
      ROOT,
      LinkDirection.Both,
      10,
      windowForCursor()
    );

    expect(mocks.artifactFindMany.mock.calls[0]?.[0].where).toEqual({
      id: { in: [ROOT, HUB] },
      organizationId: ORG,
      AND: [sourceVisibleArtifactWhere(ORG)],
    });
  });

  it("chunks the endpoint read at the Postgres bind ceiling", async () => {
    const endpointCount = ENDPOINT_ID_CHUNK_SIZE + 10;
    const links = Array.from({ length: endpointCount - 1 }, (_, i) =>
      makeLinkRow(`l-${i}`, ROOT, `leaf-${i}`)
    );
    mockGraph([links]);

    await hydrateLinksWithEndpoints(ORG, links);

    expect(mocks.artifactFindMany).toHaveBeenCalledTimes(2);
    const widths = mocks.artifactFindMany.mock.calls.map(
      (call) =>
        (call[0] as { where: { id: { in: string[] } } }).where.id.in.length
    );
    expect(widths[0]).toBe(ENDPOINT_ID_CHUNK_SIZE);
    expect(widths[1]).toBe(endpointCount - ENDPOINT_ID_CHUNK_SIZE);
  });

  it("hydrates only the page, however large the traversal", async () => {
    const linkCount = ARTIFACT_LINK_PAGE_SIZE + 500;
    mockGraph([
      Array.from({ length: linkCount }, (_, i) =>
        makeLinkRow(`l-${i}`, ROOT, `leaf-${i}`)
      ),
    ]);

    const page = await artifactLinksService.findResolvedLinkTreePage(
      ORG,
      ROOT,
      LinkDirection.Both,
      10,
      windowForCursor()
    );

    expect(page.items).toHaveLength(ARTIFACT_LINK_PAGE_SIZE);
    expect(page.nextCursor).toBe(String(ARTIFACT_LINK_PAGE_SIZE));
    const requestedIds = mocks.artifactFindMany.mock.calls.flatMap(
      (call) => (call[0] as { where: { id: { in: string[] } } }).where.id.in
    );
    expect(requestedIds).toHaveLength(ARTIFACT_LINK_PAGE_SIZE + 1);
  });

  it("omits nextCursor rather than nulling it on the last page", async () => {
    const linkCount = ARTIFACT_LINK_PAGE_SIZE + 500;
    mockGraph([
      Array.from({ length: linkCount }, (_, i) =>
        makeLinkRow(`l-${i}`, ROOT, `leaf-${i}`)
      ),
    ]);

    const last = await artifactLinksService.findResolvedLinkTreePage(
      ORG,
      ROOT,
      LinkDirection.Both,
      10,
      windowForCursor(ARTIFACT_LINK_PAGE_SIZE)
    );

    expect(last.items).toHaveLength(500);
    expect("nextCursor" in last).toBe(false);
  });

  it("emits the cursor from the RAW peek row, not the hydrated count", async () => {
    const linkCount = ARTIFACT_LINK_PAGE_SIZE + 500;
    mockGraph(
      [
        Array.from({ length: linkCount }, (_, i) =>
          makeLinkRow(`l-${i}`, ROOT, `leaf-${i}`)
        ),
      ],
      new Set([`leaf-${ARTIFACT_LINK_PAGE_SIZE}`, "leaf-5"])
    );

    const page = await artifactLinksService.findResolvedLinkTreePage(
      ORG,
      ROOT,
      LinkDirection.Both,
      10,
      windowForCursor()
    );

    expect(page.items).toHaveLength(ARTIFACT_LINK_PAGE_SIZE - 1);
    expect(page.nextCursor).toBe(String(ARTIFACT_LINK_PAGE_SIZE));
  });

  it("resumes at the cursor without repeating or skipping a link", async () => {
    const linkCount = ARTIFACT_LINK_PAGE_SIZE + 500;
    const level = Array.from({ length: linkCount }, (_, i) =>
      makeLinkRow(`l-${i}`, ROOT, `leaf-${i}`)
    );

    mockGraph([level]);
    const first = await artifactLinksService.findResolvedLinkTreePage(
      ORG,
      ROOT,
      LinkDirection.Both,
      10,
      windowForCursor()
    );

    mockGraph([level]);
    const second = await artifactLinksService.findResolvedLinkTreePage(
      ORG,
      ROOT,
      LinkDirection.Both,
      10,
      windowForCursor(Number(first.nextCursor))
    );

    const ids = [...first.items, ...second.items].map((link) => link.id);
    expect(new Set(ids).size).toBe(linkCount);
    expect(ids).toHaveLength(linkCount);
  });

  it("reports an oversize traversal BEFORE the allocating read", async () => {
    const linkCount = OVERSIZE_LINK_TREE_LINK_COUNT;
    mockGraph([
      Array.from({ length: linkCount }, (_, i) =>
        makeLinkRow(`l-${i}`, ROOT, `leaf-${i}`)
      ),
    ]);

    await artifactLinksService.findResolvedLinkTreePage(
      ORG,
      ROOT,
      LinkDirection.Both,
      10,
      windowForCursor(),
      LinkType.Produces
    );

    expect(mocks.warn).toHaveBeenCalledWith("artifact_link_tree_oversize", {
      organizationId: ORG,
      artifactId: ROOT,
      direction: LinkDirection.Both,
      maxDepth: 10,
      linkType: LinkType.Produces,
      links: linkCount,
      distinctEndpoints: linkCount + 1,
      threshold: OVERSIZE_LINK_TREE_LINK_COUNT,
    });
    expect(mocks.warn.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.artifactFindMany.mock.invocationCallOrder[0] as number
    );
  });

  it("stays silent for a normally-sized tree", async () => {
    mockGraph([[makeLinkRow("l-1", ROOT, HUB)]]);

    await artifactLinksService.findResolvedLinkTreePage(
      ORG,
      ROOT,
      LinkDirection.Both,
      10,
      windowForCursor()
    );

    expect(mocks.warn).not.toHaveBeenCalled();
  });
});

describe("oversize record — per-org emission bound (#7126)", () => {
  const WINDOW_START = new Date("2026-09-11T00:00:00.000Z").getTime();
  const OVERSIZE_LEVEL = Array.from(
    { length: OVERSIZE_LINK_TREE_LINK_COUNT },
    (_, i) => makeLinkRow(`l-${i}`, ROOT, `leaf-${i}`)
  );

  beforeEach(() => {
    vi.clearAllMocks();
    oversizeLinkTreeThrottle.clear();
    mocks.findByIds.mockResolvedValue(new Map());
    mocks.matchingGitHubPullRequestUrl.mockReturnValue(null);
    const db = {
      artifactLink: { findMany: mocks.linkFindMany },
      artifactLinkTreePage: {
        createMany: vi.fn().mockResolvedValue({ count: 1 }),
        findFirst: vi.fn().mockResolvedValue(null),
      },
      artifact: { findMany: mocks.artifactFindMany },
    };
    mocks.withDb.mockImplementation((cb: (client: typeof db) => unknown) =>
      cb(db)
    );
    vi.useFakeTimers();
    vi.setSystemTime(WINDOW_START);
  });

  afterEach(() => {
    vi.useRealTimers();
    oversizeLinkTreeThrottle.clear();
  });

  async function readOversizeTree(organizationId: string): Promise<void> {
    mockGraph([OVERSIZE_LEVEL]);
    await artifactLinksService.findResolvedLinkTreePage(
      organizationId,
      ROOT,
      LinkDirection.Both,
      10,
      windowForCursor()
    );
  }

  function detailWarns() {
    return mocks.warn.mock.calls.filter(
      (call) => call[0] === "artifact_link_tree_oversize"
    );
  }

  function rollupWarns() {
    return mocks.warn.mock.calls.filter(
      (call) => call[0] === "artifact_link_tree_oversize_suppressed"
    );
  }

  it("caps detail records per org per window and rolls the rest up", async () => {
    const overBudget = 3;
    for (
      let i = 0;
      i < OVERSIZE_LINK_TREE_MAX_PER_WINDOW + overBudget;
      i += 1
    ) {
      await readOversizeTree(ORG);
    }
    vi.setSystemTime(WINDOW_START + 30_000);
    await readOversizeTree(ORG);

    expect(detailWarns()).toHaveLength(OVERSIZE_LINK_TREE_MAX_PER_WINDOW);
    expect(rollupWarns()).toHaveLength(0);

    vi.setSystemTime(WINDOW_START + 61_000);
    await readOversizeTree(ORG);

    expect(rollupWarns()).toEqual([
      [
        "artifact_link_tree_oversize_suppressed",
        {
          organizationId: ORG,
          suppressed: overBudget + 1,
          flushedBy: EmissionRollupCause.Window,
          threshold: OVERSIZE_LINK_TREE_LINK_COUNT,
        },
      ],
    ]);
    expect(detailWarns()).toHaveLength(OVERSIZE_LINK_TREE_MAX_PER_WINDOW + 1);
  });

  it("spends the budget per org, so one tenant cannot silence another", async () => {
    for (let i = 0; i < OVERSIZE_LINK_TREE_MAX_PER_WINDOW + 2; i += 1) {
      await readOversizeTree(ORG);
    }
    expect(detailWarns()).toHaveLength(OVERSIZE_LINK_TREE_MAX_PER_WINDOW);

    await readOversizeTree("org-2");

    expect(detailWarns().at(-1)?.[1]).toMatchObject({
      organizationId: "org-2",
    });
  });

  it("drains a closed window on a later read, so a quiet org still rolls up", async () => {
    for (let i = 0; i < OVERSIZE_LINK_TREE_MAX_PER_WINDOW + 1; i += 1) {
      await readOversizeTree(ORG);
    }
    expect(rollupWarns()).toHaveLength(0);

    vi.setSystemTime(WINDOW_START + 61_000);
    await readOversizeTree("org-3");

    expect(rollupWarns()).toEqual([
      [
        "artifact_link_tree_oversize_suppressed",
        {
          organizationId: ORG,
          suppressed: 1,
          flushedBy: EmissionRollupCause.Expiry,
          threshold: OVERSIZE_LINK_TREE_LINK_COUNT,
        },
      ],
    ]);
  });
});
