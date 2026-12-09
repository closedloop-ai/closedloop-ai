import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { encodeComponentSlug } from "@repo/api/src/types/agent-component-analytics";
import {
  SYNCED_COMPONENT_VARIANTS_MAX,
  SyncedComponentVariantsTruncatedReason,
} from "@repo/api/src/types/synced-component-content";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  Prisma: { TransactionIsolationLevel: { RepeatableRead: "RepeatableRead" } },
  listByArtifactIds: vi.fn(),
}));

vi.mock("@repo/database", () => ({
  withDb: mocks.withDb,
  Prisma: mocks.Prisma,
}));

vi.mock("../../agent-sessions/service", () => ({
  agentSessionsService: {
    listByArtifactIds: mocks.listByArtifactIds,
  },
}));

import { agentComponentsService } from "../service";

const ORGANIZATION_ID = "org-1";
const COMPONENT_KEY = "my-skill";
const SLUG = encodeComponentSlug(AgentComponentKind.Skill, COMPONENT_KEY, null);

const DETAIL_VERSION_ROWS_CAP = 20;

const MAX_REVISIONS_PER_FAMILY_PER_SYNC = SYNCED_COMPONENT_VARIANTS_MAX + 1;

const FAMILY_CAP = SyncedComponentVariantsTruncatedReason.FamilyCap;

function familyCapped(overrides: Record<string, unknown> = {}) {
  return {
    variantsTruncated: true,
    variantsTruncatedReason: FAMILY_CAP,
    ...overrides,
  };
}

function inventoryRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "ac-1",
    organizationId: ORGANIZATION_ID,
    computeTargetId: "target-1",
    componentKind: AgentComponentKind.Skill,
    componentKey: COMPONENT_KEY,
    externalComponentId: `skill::${COMPONENT_KEY}`,
    harness: "claude",
    name: "My Skill",
    sourceUrl: null,
    installPath: null,
    packId: null,
    scope: null,
    projectPath: null,
    description: null,
    metadata: null,
    content: "BODY",
    contentHash: "hash-0",
    resolvedState: "resolved",
    variantsTruncated: false,
    variantsTruncatedReason: null,
    firstSeenAt: new Date("2026-01-01T00:00:00.000Z"),
    lastSeenAt: new Date("2026-01-10T00:00:00.000Z"),
    computeTarget: { id: "target-1", userId: "user-1" },
    sessionUsages: [],
    ...overrides,
  };
}

function versionRow(index: number) {
  return {
    contentHash: `hash-${index}`,
    source: "",
    format: "md",
    firstSeenAt: new Date("2026-01-01T00:00:00.000Z"),
    content: `BODY ${index}`,
    definitionVersion: null,
  };
}

function installDetailDb(
  inventory: Record<string, unknown>[],
  versionCount: number
) {
  const versionFindMany = vi.fn(
    (args: {
      select: Record<string, unknown>;
      skip?: number;
      take?: number;
    }) => {
      const all = Array.from({ length: versionCount }, (_, index) =>
        versionRow(index)
      );
      const from = args.skip ?? 0;
      return Promise.resolve(all.slice(from, from + (args.take ?? all.length)));
    }
  );

  const db = {
    agentComponent: {
      findMany: vi.fn().mockResolvedValue(inventory),
      groupBy: vi.fn().mockResolvedValue([]),
    },
    agentComponentVersion: { findMany: versionFindMany },
    agentComponentSessionUsage: {
      findMany: vi.fn().mockResolvedValue([]),
      groupBy: vi.fn().mockResolvedValue([]),
    },
    agentComponentInvocation: {
      findMany: vi.fn().mockResolvedValue([]),
      groupBy: vi.fn().mockResolvedValue([]),
    },
    artifactLink: { findMany: vi.fn().mockResolvedValue([]) },
    sessionDetail: { findMany: vi.fn().mockResolvedValue([]) },
    definitionVersion: { findMany: vi.fn().mockResolvedValue([]) },
    sourceOccurrence: { findMany: vi.fn().mockResolvedValue([]) },
    user: { findMany: vi.fn().mockResolvedValue([]) },
    computeTarget: { findMany: vi.fn().mockResolvedValue([]) },
  };
  mocks.withDb.mockImplementation((callback: (client: unknown) => unknown) =>
    callback(db)
  );
  mocks.withDb.tx.mockImplementation((callback: (client: unknown) => unknown) =>
    callback(db)
  );
  return { versionFindMany };
}

const FINGERPRINT = "a".repeat(64);
const ALIAS_KEY = "aliased-skill";
const HASH_SLUG = encodeComponentSlug(AgentComponentKind.Skill, FINGERPRINT);

function aliasInventoryRow(overrides: Record<string, unknown> = {}) {
  return inventoryRow({
    id: "ac-alias",
    componentKey: ALIAS_KEY,
    externalComponentId: `skill::${ALIAS_KEY}`,
    name: "Aliased Skill",
    contentHash: FINGERPRINT,
    computeTargetId: "target-2",
    computeTarget: { id: "target-2", userId: "user-2" },
    ...overrides,
  });
}

function installMultiNameDetailDb(
  inventory: Record<string, unknown>[],
  revisionsByKey: Record<string, number>
) {
  const revisions = Object.entries(revisionsByKey).flatMap(([key, count]) =>
    Array.from({ length: count }, (_, index) => ({
      ...versionRow(index),
      componentKey: key,
      contentHash: `hash-${key}-${index}`,
    }))
  );

  const versionFindMany = vi.fn(
    (args: {
      where?: Record<string, unknown>;
      select?: Record<string, unknown>;
      skip?: number;
      take?: number;
    }) => {
      if (args.select?.componentKey === true) {
        if (args.where?.definitionVersion) {
          return Promise.resolve([]);
        }
        return Promise.resolve(
          Object.keys(revisionsByKey).map((key) => ({
            componentKey: key,
            contentHash: FINGERPRINT,
          }))
        );
      }
      const or = args.where?.OR;
      if (!Array.isArray(or)) {
        return Promise.resolve([]);
      }
      const asked = new Set(
        or.map(
          (clause: { componentKey?: { equals?: string } }) =>
            clause.componentKey?.equals
        )
      );
      const matched = revisions.filter((row) => asked.has(row.componentKey));
      const from = args.skip ?? 0;
      return Promise.resolve(
        matched.slice(from, from + (args.take ?? matched.length))
      );
    }
  );

  const db = {
    agentComponent: {
      findMany: vi.fn().mockResolvedValue(inventory),
      findFirst: vi.fn().mockResolvedValue(null),
      groupBy: vi.fn().mockResolvedValue([]),
    },
    agentComponentVersion: { findMany: versionFindMany },
    agentComponentSessionUsage: {
      findMany: vi.fn().mockResolvedValue([]),
      groupBy: vi.fn().mockResolvedValue([]),
    },
    agentComponentInvocation: {
      findMany: vi.fn().mockResolvedValue([]),
      groupBy: vi.fn().mockResolvedValue([]),
    },
    artifactLink: { findMany: vi.fn().mockResolvedValue([]) },
    sessionDetail: { findMany: vi.fn().mockResolvedValue([]) },
    definitionVersion: { findMany: vi.fn().mockResolvedValue([]) },
    sourceOccurrence: { findMany: vi.fn().mockResolvedValue([]) },
    user: { findMany: vi.fn().mockResolvedValue([]) },
    computeTarget: { findMany: vi.fn().mockResolvedValue([]) },
  };
  mocks.withDb.mockImplementation((callback: (client: unknown) => unknown) =>
    callback(db)
  );
  mocks.withDb.tx.mockImplementation((callback: (client: unknown) => unknown) =>
    callback(db)
  );
  return { versionFindMany };
}

describe("getDetailForOrg — ISS-5029 versionsTruncated", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listByArtifactIds.mockResolvedValue([]);
  });

  it("OMITS the marker when neither cap bound", async () => {
    installDetailDb([inventoryRow()], 3);

    const detail = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      SLUG
    );

    expect(detail?.versions).toHaveLength(3);
    expect(Object.hasOwn(detail ?? {}, "versionsTruncated")).toBe(false);
  });

  it("OMITS the marker at EXACTLY the read cap — a full page is not a truncated one", async () => {
    installDetailDb([inventoryRow()], DETAIL_VERSION_ROWS_CAP);

    const detail = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      SLUG
    );

    expect(detail?.versions).toHaveLength(DETAIL_VERSION_ROWS_CAP);
    expect(Object.hasOwn(detail ?? {}, "versionsTruncated")).toBe(false);
  });

  it("SETS the marker when the read's own take bound, and still returns exactly the cap", async () => {
    const { versionFindMany } = installDetailDb(
      [inventoryRow()],
      DETAIL_VERSION_ROWS_CAP + 5
    );

    const detail = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      SLUG
    );

    expect(detail?.versionsTruncated).toBe(true);
    expect(detail?.versions).toHaveLength(DETAIL_VERSION_ROWS_CAP);
    const [bodyRead, sentinelRead] = versionFindMany.mock.calls.map(
      (call) => call[0]
    );
    expect(bodyRead.take).toBe(DETAIL_VERSION_ROWS_CAP);
    expect(bodyRead.select.content).toBe(true);
    expect(sentinelRead.skip).toBe(DETAIL_VERSION_ROWS_CAP);
    expect(sentinelRead.take).toBe(1);
    expect(Object.hasOwn(sentinelRead.select, "content")).toBe(false);
  });

  it("SETS the marker when a DEVICE could not ship everything it holds and the cloud is provably behind", async () => {
    installDetailDb([inventoryRow(familyCapped())], 2);

    const detail = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      SLUG
    );

    expect(detail?.versions).toHaveLength(2);
    expect(detail?.versionsTruncated).toBe(true);
  });

  it("STAYS SILENT when a device is capped but the cloud already holds more than one sync could carry", async () => {
    installDetailDb(
      [inventoryRow(familyCapped())],
      MAX_REVISIONS_PER_FAMILY_PER_SYNC + 1
    );

    const detail = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      SLUG
    );

    expect(detail?.versions).toHaveLength(
      MAX_REVISIONS_PER_FAMILY_PER_SYNC + 1
    );
    expect(Object.hasOwn(detail ?? {}, "versionsTruncated")).toBe(false);
  });

  it("SETS the marker at EXACTLY the one-sync ceiling — that count is still reachable in one batch", async () => {
    installDetailDb(
      [inventoryRow(familyCapped())],
      MAX_REVISIONS_PER_FAMILY_PER_SYNC
    );

    const detail = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      SLUG
    );

    expect(detail?.versionsTruncated).toBe(true);
  });

  it("STAYS SILENT when the device only hit its BYTE BUDGET, whose stop proves nothing", async () => {
    installDetailDb(
      [
        inventoryRow({
          variantsTruncated: true,
          variantsTruncatedReason:
            SyncedComponentVariantsTruncatedReason.ByteBudget,
        }),
      ],
      2
    );

    const detail = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      SLUG
    );

    expect(detail?.versions).toHaveLength(2);
    expect(Object.hasOwn(detail ?? {}, "versionsTruncated")).toBe(false);
  });

  it("STAYS SILENT on a cap reason this cloud does not recognize", async () => {
    installDetailDb(
      [
        inventoryRow({
          variantsTruncated: true,
          variantsTruncatedReason: "some_future_cap",
        }),
      ],
      2
    );

    const detail = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      SLUG
    );

    expect(Object.hasOwn(detail ?? {}, "versionsTruncated")).toBe(false);
  });

  it("STAYS SILENT when a marker-aware device reports truncation with NO reason at all", async () => {
    installDetailDb(
      [
        inventoryRow({
          variantsTruncated: true,
          variantsTruncatedReason: null,
        }),
      ],
      2
    );

    const detail = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      SLUG
    );

    expect(Object.hasOwn(detail ?? {}, "versionsTruncated")).toBe(false);
  });

  it("the READ cap still wins over the one-sync ceiling", async () => {
    installDetailDb(
      [inventoryRow(familyCapped())],
      DETAIL_VERSION_ROWS_CAP + 5
    );

    const detail = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      SLUG
    );

    expect(detail?.versionsTruncated).toBe(true);
  });

  it("folds the device marker across every inventory row — one truncating device is enough", async () => {
    installDetailDb(
      [
        inventoryRow({ variantsTruncated: false }),
        inventoryRow({
          id: "ac-2",
          computeTargetId: "target-2",
          computeTarget: { id: "target-2", userId: "user-2" },
          variantsTruncated: true,
          variantsTruncatedReason: FAMILY_CAP,
        }),
      ],
      2
    );

    const detail = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      SLUG
    );

    expect(detail?.versionsTruncated).toBe(true);
  });

  it("STAYS SILENT when the only truncating device reports on a name the version count does not cover", async () => {
    installDetailDb(
      [
        inventoryRow({ variantsTruncated: false }),
        inventoryRow({
          id: "ac-2",
          computeTargetId: "target-2",
          computeTarget: { id: "target-2", userId: "user-2" },
          componentKey: "other-name",
          name: "Other Name",
          variantsTruncated: true,
          variantsTruncatedReason: FAMILY_CAP,
        }),
      ],
      2
    );

    const detail = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      SLUG
    );

    expect(detail?.versions).toHaveLength(2);
    expect(Object.hasOwn(detail ?? {}, "versionsTruncated")).toBe(false);
  });

  it("reads the identity's revisions under EVERY name that shares the content", async () => {
    installMultiNameDetailDb([aliasInventoryRow(), inventoryRow()], {
      [COMPONENT_KEY]: 2,
      [ALIAS_KEY]: 2,
    });

    const detail = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      HASH_SLUG
    );

    expect(detail?.versions).toHaveLength(4);
    expect(Object.hasOwn(detail ?? {}, "versionsTruncated")).toBe(false);
  });

  it("SETS the marker when the identity's revisions ACROSS names exceed the read cap, though neither name alone does", async () => {
    installMultiNameDetailDb([aliasInventoryRow(), inventoryRow()], {
      [COMPONENT_KEY]: 12,
      [ALIAS_KEY]: 12,
    });

    const detail = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      HASH_SLUG
    );

    expect(detail?.versions).toHaveLength(DETAIL_VERSION_ROWS_CAP);
    expect(detail?.versionsTruncated).toBe(true);
  });

  it("folds a device capped under an ALTERNATE name of the identity, now that the count covers it", async () => {
    installMultiNameDetailDb(
      [aliasInventoryRow(familyCapped()), inventoryRow()],
      { [COMPONENT_KEY]: 1, [ALIAS_KEY]: 1 }
    );

    const detail = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      HASH_SLUG
    );

    expect(detail?.versionsTruncated).toBe(true);
  });

  it("still folds a truncating device whose key differs only in CASE", async () => {
    installDetailDb(
      [
        inventoryRow({
          componentKey: COMPONENT_KEY.toUpperCase(),
          variantsTruncated: true,
          variantsTruncatedReason: FAMILY_CAP,
        }),
      ],
      2
    );

    const detail = await agentComponentsService.getDetailForOrg(
      ORGANIZATION_ID,
      SLUG
    );

    expect(detail?.versionsTruncated).toBe(true);
  });
});
