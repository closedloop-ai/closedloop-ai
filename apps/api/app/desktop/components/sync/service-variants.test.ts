import { Status } from "@repo/api/src/types/result";
import { SyncedComponentVariantsTruncatedReason } from "@repo/api/src/types/synced-component-content";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  findOwnedDeviceById: vi.fn(),
  upsert: vi.fn(),
  versionUpsert: vi.fn(),
  versionUpdate: vi.fn(),
  versionCreateMany: vi.fn(),
  versionUpdateMany: vi.fn(),
  versionFindMany: vi.fn(),
  versionExecuteRaw: vi.fn(),
  registerDefinitionVersion: vi.fn(),
  ensureDefinitionVersions: vi.fn((_tx: unknown, inputs: readonly unknown[]) =>
    Promise.resolve(inputs.map((_input, index) => `variant-version-${index}`))
  ),
  relinkActiveForComputeTarget: vi.fn(),
  componentFindMany: vi.fn(),
  logInfo: vi.fn(),
  logWarn: vi.fn(),
  indexManyAfterCommit: vi.fn(),
  removeManyAfterCommit: vi.fn(),
}));

vi.mock("@repo/database", async (importOriginal) => ({
  Prisma: (await importOriginal<typeof import("@repo/database")>()).Prisma,
  withDb: mocks.withDb,
  SourceAccessState: { accessible: "accessible", inaccessible: "inaccessible" },
}));

vi.mock("@/app/compute-targets/service", () => ({
  computeTargetsService: { findOwnedDeviceById: mocks.findOwnedDeviceById },
}));

vi.mock("@repo/observability/log", () => ({
  log: { info: mocks.logInfo, warn: mocks.logWarn },
}));

vi.mock("@/app/agent-sessions/service/component-invocations", () => ({
  agentComponentInvocationsService: {
    relinkActiveForComputeTarget: mocks.relinkActiveForComputeTarget,
  },
}));

vi.mock("@/app/definition-registry/service", () => ({
  registerDefinitionVersion: mocks.registerDefinitionVersion,
  ensureDefinitionVersions: mocks.ensureDefinitionVersions,
}));

vi.mock("@/app/search/search-index-service", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/app/search/search-index-service")>();
  return {
    ...actual,
    searchIndexService: {
      indexManyAfterCommit: mocks.indexManyAfterCommit,
      removeManyAfterCommit: mocks.removeManyAfterCommit,
    },
  };
});

import { desktopComponentsSyncService } from "./service";

const ORG_ID = "org-variants-1";
const USER_ID = "user-variants-1";
const CLERK_USER_ID = "clerk-variants-1";
const COMPUTE_TARGET_ID = "target-variants-1";

function buildComponent(overrides: Record<string, unknown> = {}) {
  return {
    externalId: "agent::reviewer",
    componentKind: "agent",
    harness: "claude",
    name: "Reviewer",
    componentKey: "reviewer",
    version: null,
    description: null,
    sourceUrl: null,
    installPath: "/home/u/.claude/agents/reviewer.md",
    packId: null,
    scope: null,
    projectPath: null,
    metadata: null,
    content: "PRIMARY BODY",
    contentHash: "hash-primary",
    firstSeenAt: "2026-01-01T00:00:00.000Z",
    lastSeenAt: "2026-01-10T00:00:00.000Z",
    uninstalledAt: null,
    ...overrides,
  };
}

function buildInput(components: Record<string, unknown>[]) {
  return {
    clerkUserId: CLERK_USER_ID,
    computeTargetId: COMPUTE_TARGET_ID,
    organizationId: ORG_ID,
    payload: {
      schemaVersion: 1 as const,
      batchId: "22222222-2222-4222-8222-222222222222",
      syncMode: "incremental" as const,
      componentCount: components.length,
      components,
    } as never,
    userId: USER_ID,
  };
}

function installOwnedTarget() {
  mocks.findOwnedDeviceById.mockResolvedValue({ id: COMPUTE_TARGET_ID });
  mocks.upsert.mockImplementation((args: { create: Record<string, unknown> }) =>
    Promise.resolve({
      id: "ac-1",
      organizationId: ORG_ID,
      componentKind: args.create.componentKind,
      externalComponentId: args.create.externalComponentId,
      name: args.create.name ?? null,
      componentKey: args.create.componentKey ?? null,
      description: null,
      updatedAt: new Date("2026-02-01T00:00:00.000Z"),
      uninstalledAt: null,
      contentHash: args.create.contentHash ?? null,
    })
  );
  mocks.versionUpsert.mockResolvedValue({});
  mocks.versionUpdate.mockResolvedValue({});
  mocks.versionCreateMany.mockResolvedValue({ count: 0 });
  mocks.versionUpdateMany.mockResolvedValue({ count: 0 });
  mocks.versionExecuteRaw.mockResolvedValue(0);
  mocks.versionFindMany.mockResolvedValue([]);
  mocks.registerDefinitionVersion.mockResolvedValue("definition-version-1");
  mocks.relinkActiveForComputeTarget.mockResolvedValue(0);
  mocks.componentFindMany.mockResolvedValue([]);
  const db = {
    agentComponent: {
      findMany: mocks.componentFindMany,
      upsert: mocks.upsert,
    },
    agentComponentVersion: {
      findMany: mocks.versionFindMany,
      upsert: mocks.versionUpsert,
      update: mocks.versionUpdate,
      createMany: mocks.versionCreateMany,
      updateMany: mocks.versionUpdateMany,
    },
    $executeRaw: mocks.versionExecuteRaw,
  };
  const run = (callback: (db: unknown) => unknown) => callback(db);
  mocks.withDb.mockImplementation(run);
  mocks.withDb.tx.mockImplementation(run);
}

function writtenVersionHashes(): string[] {
  const primary = mocks.versionUpsert.mock.calls.map(
    (call) =>
      call[0].where.organizationId_componentKind_componentKey_source_contentHash
        .contentHash
  );
  return [...primary, ...variantRows().map((row) => row.contentHash)];
}

function variantRows(): Record<string, string>[] {
  return mocks.versionCreateMany.mock.calls.flatMap(
    (call) => call[0].data as Record<string, string>[]
  );
}

describe("desktopComponentsSyncService.sync — ISS-4662 retained variants", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    installOwnedTarget();
  });

  it("writes one version row per retained variant alongside the primary", async () => {
    const result = await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({
          variants: [
            {
              contentHash: "hash-project",
              content: "PROJECT BODY",
              format: "md",
              firstSeenAt: "2026-01-03T00:00:00.000Z",
              lastSeenAt: "2026-01-09T00:00:00.000Z",
            },
          ],
        }),
      ])
    );

    expect(result.ok).toBe(true);
    expect(writtenVersionHashes()).toEqual(["hash-primary", "hash-project"]);
  });

  it("keys the variant row on the SAME version identity as the primary, differing only by content hash", async () => {
    await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({
          variants: [{ contentHash: "hash-project", content: "PROJECT BODY" }],
        }),
      ])
    );

    const [variantRow] = variantRows();
    expect(variantRow).toMatchObject({
      organizationId: ORG_ID,
      componentKind: "agent",
      componentKey: "reviewer",
      source: "",
      contentHash: "hash-project",
      content: "PROJECT BODY",
    });
    expect(mocks.versionCreateMany.mock.calls[0][0].skipDuplicates).toBe(true);
  });

  it("persists each redacted revision's usage digest, NULL for a clean one, and the redacted body over an existing primary row", async () => {
    await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({
          content: "PRIMARY [REDACTED:ghp]",
          usageScopeHash: "a".repeat(64),
          variants: [
            {
              contentHash: "hash-secret",
              content: "OLD [REDACTED:ghp]",
              usageScopeHash: "b".repeat(64),
            },
            { contentHash: "hash-clean", content: "CLEAN BODY" },
          ],
        }),
      ])
    );

    expect(mocks.versionUpsert.mock.calls[0][0].create.usageScopeHash).toBe(
      "a".repeat(64)
    );
    expect(mocks.versionUpsert.mock.calls[0][0].update).toEqual({
      usageScopeHash: "a".repeat(64),
      content: "PRIMARY [REDACTED:ghp]",
    });
    expect(variantRows().map((row) => row.usageScopeHash)).toEqual([
      "b".repeat(64),
      null,
    ]);
  });

  it("writes a sent variant usage digest onto an existing row, and nothing for a clean variant", async () => {
    await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({
          variants: [
            {
              contentHash: "hash-secret",
              content: "OLD [REDACTED:ghp]",
              usageScopeHash: "b".repeat(64),
            },
            { contentHash: "hash-clean", content: "CLEAN BODY" },
          ],
        }),
      ])
    );

    const secretRow = variantRows()[0];
    const digestWrites = rawStatements("SET usage_scope_hash");
    expect(digestWrites).toHaveLength(1);
    expect(digestWrites[0]?.values).toEqual([
      secretRow.organizationId,
      secretRow.componentKind,
      secretRow.componentKey,
      secretRow.source,
      "hash-secret",
      "b".repeat(64),
    ]);
  });

  it("does not register a DefinitionVersion for a variant (its provenance belongs to the primary's file)", async () => {
    await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({
          variants: [{ contentHash: "hash-project", content: "PROJECT BODY" }],
        }),
      ])
    );

    expect(mocks.registerDefinitionVersion).toHaveBeenCalledTimes(1);
    expect(mocks.registerDefinitionVersion.mock.calls[0][1].content).toBe(
      "PRIMARY BODY"
    );
  });

  it("ISS-14298: links each variant row to its provenance-free DefinitionVersion, never moving an existing link", async () => {
    await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({
          variants: [
            {
              contentHash: "hash-project",
              content: "PROJECT BODY",
              format: "md",
              firstSeenAt: "2026-01-02T00:00:00.000Z",
              lastSeenAt: "2026-01-05T00:00:00.000Z",
            },
          ],
        }),
      ])
    );

    expect(mocks.ensureDefinitionVersions).toHaveBeenCalledTimes(1);
    const ensured = {
      organizationId: ORG_ID,
      componentKind: "agent",
      storedComponentKind: "agent",
      content: "PROJECT BODY",
      format: "md",
    };
    expect(mocks.ensureDefinitionVersions.mock.calls[0]?.[1]).toEqual([
      { ...ensured, observedAt: new Date("2026-01-02T00:00:00.000Z") },
      { ...ensured, observedAt: new Date("2026-01-05T00:00:00.000Z") },
    ]);
    const links = rawStatements("SET definition_version_id");
    expect(links).toHaveLength(1);
    expect(links[0]?.sql).toContain("definition_version_id IS NULL");
    expect(links[0]?.values).toEqual([
      ORG_ID,
      "agent",
      "reviewer",
      "",
      "hash-project",
      "variant-version-0",
    ]);
  });

  it("falls back to the component-level inferred format when a variant omits its own", async () => {
    await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({
          componentKind: "mcp",
          installPath: "/home/u/.claude/mcp/thing.json",
          variants: [{ contentHash: "hash-b", content: "{}" }],
        }),
      ])
    );

    expect(variantRows()[0]?.format).toBe("json");
  });

  it("skips a variant whose hash equals the primary's instead of re-upserting it", async () => {
    await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({
          variants: [{ contentHash: "hash-primary", content: "PRIMARY BODY" }],
        }),
      ])
    );

    expect(writtenVersionHashes()).toEqual(["hash-primary"]);
  });

  it("writes retained variants even when the primary display row carries no content", async () => {
    await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({
          content: null,
          contentHash: null,
          variants: [{ contentHash: "hash-only", content: "ONLY BODY" }],
        }),
      ])
    );

    expect(writtenVersionHashes()).toEqual(["hash-only"]);
  });

  it("OLD desktop: a payload that omits `variants` writes exactly the one primary version row", async () => {
    const component = buildComponent();
    expect(Object.hasOwn(component, "variants")).toBe(false);

    const result = await desktopComponentsSyncService.sync(
      buildInput([component])
    );

    expect(result.ok).toBe(true);
    expect(writtenVersionHashes()).toEqual(["hash-primary"]);
  });

  it("degrades an explicitly empty or null `variants` to the old behaviour rather than failing", async () => {
    for (const variants of [[], null, undefined]) {
      vi.clearAllMocks();
      installOwnedTarget();
      const result = await desktopComponentsSyncService.sync(
        buildInput([buildComponent({ variants })])
      );
      expect(result.ok).toBe(true);
      expect(writtenVersionHashes()).toEqual(["hash-primary"]);
    }
  });

  it("NEWER desktop: an unknown extra field on a variant never drops the component", async () => {
    const result = await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({
          variants: [
            {
              contentHash: "hash-project",
              content: "PROJECT BODY",
              somethingNewer: "from-the-future",
            },
          ],
        }),
      ])
    );

    expect(result.ok).toBe(true);
    expect(writtenVersionHashes()).toEqual(["hash-primary", "hash-project"]);
    expect(mocks.upsert).toHaveBeenCalledTimes(1);
  });

  it("still gates variants behind the ownership check (no write on an unowned target)", async () => {
    mocks.findOwnedDeviceById.mockResolvedValue(null);

    const result = await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({
          variants: [{ contentHash: "hash-project", content: "PROJECT BODY" }],
        }),
      ])
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBe(Status.Forbidden);
    }
    expect(mocks.versionUpsert).not.toHaveBeenCalled();
    expect(mocks.versionCreateMany).not.toHaveBeenCalled();
  });

  it("writes a whole batch's variants in ONE set-based insert, not one round trip each", async () => {
    const components = Array.from({ length: 20 }, (_, i) =>
      buildComponent({
        externalId: `agent::a-${i}`,
        componentKey: `a-${i}`,
        contentHash: `hash-primary-${i}`,
        variants: [
          { contentHash: `hash-v1-${i}`, content: "V1" },
          { contentHash: `hash-v2-${i}`, content: "V2" },
        ],
      })
    );

    await desktopComponentsSyncService.sync(buildInput(components));

    expect(mocks.versionCreateMany).toHaveBeenCalledTimes(1);
    expect(variantRows()).toHaveLength(40);
  });

  it("widens an existing version window monotonically instead of moving it backward", async () => {
    await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({
          variants: [
            {
              contentHash: "hash-project",
              content: "PROJECT BODY",
              firstSeenAt: "2026-01-03T00:00:00.000Z",
              lastSeenAt: "2026-01-09T00:00:00.000Z",
            },
          ],
        }),
      ])
    );

    const guards = mocks.versionUpdateMany.mock.calls.map(
      (call) => call[0].where
    );
    expect(guards.some((where) => where.firstSeenAt?.gt !== undefined)).toBe(
      true
    );
    expect(guards.some((where) => where.lastSeenAt?.lt !== undefined)).toBe(
      true
    );
    for (const where of guards) {
      expect(where.OR.length).toBeGreaterThan(0);
      for (const identity of where.OR) {
        expect(identity).toMatchObject({
          organizationId: ORG_ID,
          componentKind: "agent",
          source: "",
        });
      }
    }
  });

  it("seeds the PRIMARY version row from the desktop's per-revision first-observation", async () => {
    await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({
          contentFirstSeenAt: "2026-01-04T00:00:00.000Z",
          lastSeenAt: "2026-01-10T00:00:00.000Z",
        }),
      ])
    );

    expect(mocks.versionUpsert.mock.calls[0][0].create.firstSeenAt).toEqual(
      new Date("2026-01-04T00:00:00.000Z")
    );
  });

  it("OLD desktop: falls back to the previous lastSeenAt seeding when contentFirstSeenAt is absent", async () => {
    const component = buildComponent();
    expect(Object.hasOwn(component, "contentFirstSeenAt")).toBe(false);

    await desktopComponentsSyncService.sync(buildInput([component]));

    expect(mocks.versionUpsert.mock.calls[0][0].create.firstSeenAt).toEqual(
      new Date("2026-01-10T00:00:00.000Z")
    );
  });

  it("narrows the discarded version upsert to the row's primary key", async () => {
    await desktopComponentsSyncService.sync(buildInput([buildComponent()]));

    expect(mocks.versionUpsert.mock.calls[0][0].select).toEqual({ id: true });
  });
});

describe("desktopComponentsSyncService.sync — ISS-5029 variantsTruncated", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    installOwnedTarget();
  });

  it("persists the marker AND its cap reason on BOTH create and update", async () => {
    await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({
          variantsTruncated: true,
          variantsTruncatedReason:
            SyncedComponentVariantsTruncatedReason.FamilyCap,
        }),
      ])
    );

    const args = mocks.upsert.mock.calls[0][0];
    expect(args.create.variantsTruncated).toBe(true);
    expect(args.create.variantsTruncatedReason).toBe(
      SyncedComponentVariantsTruncatedReason.FamilyCap
    );
    expect(args.update.variantsTruncated).toBe(true);
    expect(args.update.variantsTruncatedReason).toBe(
      SyncedComponentVariantsTruncatedReason.FamilyCap
    );
  });

  it("stores an unrecognized cap reason VERBATIM rather than dropping it", async () => {
    await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({
          variantsTruncated: true,
          variantsTruncatedReason: "some_future_cap",
        }),
      ])
    );

    const args = mocks.upsert.mock.calls[0][0];
    expect(args.update.variantsTruncatedReason).toBe("some_future_cap");
  });

  it("an explicit false CLEARS the stored claim and its reason", async () => {
    await desktopComponentsSyncService.sync(
      buildInput([buildComponent({ variantsTruncated: false })])
    );

    const args = mocks.upsert.mock.calls[0][0];
    expect(args.create.variantsTruncated).toBe(false);
    expect(args.update.variantsTruncated).toBe(false);
    expect(args.update.variantsTruncatedReason).toBeNull();
  });

  it("OLD desktop: an omitted marker is a Prisma NO-OP, so it cannot clear a peer device's stored true", async () => {
    const component = buildComponent();
    expect(Object.hasOwn(component, "variantsTruncated")).toBe(false);

    const result = await desktopComponentsSyncService.sync(
      buildInput([component])
    );

    expect(result.ok).toBe(true);
    const args = mocks.upsert.mock.calls[0][0];
    expect(Object.hasOwn(args.create, "variantsTruncated")).toBe(false);
    expect(Object.hasOwn(args.update, "variantsTruncated")).toBe(false);
    expect(Object.hasOwn(args.update, "variantsTruncatedReason")).toBe(false);
  });
});

function rawStatements(fragment: string): { sql: string; values: unknown[] }[] {
  return mocks.versionExecuteRaw.mock.calls
    .map(([statement, ...values]) =>
      Array.isArray(statement)
        ? { sql: statement.join("?"), values }
        : (statement as { sql: string; values: unknown[] })
    )
    .filter((statement) => statement.sql.includes(fragment));
}
