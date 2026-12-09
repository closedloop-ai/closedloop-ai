import { Status } from "@repo/api/src/types/result";
import { SearchEntityType } from "@repo/api/src/types/search-entity-kind";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DB_FANOUT_MAX_CONCURRENCY } from "@/lib/db-fanout";

vi.mock("@repo/database", async () => {
  const { databaseModuleMock } = await import(
    "@/__tests__/support/desktop/components/sync/service.test-mocks"
  );
  return databaseModuleMock();
});

vi.mock("@/app/compute-targets/service", async () => {
  const { computeTargetsModuleMock } = await import(
    "@/__tests__/support/desktop/components/sync/service.test-mocks"
  );
  return computeTargetsModuleMock();
});

vi.mock("@repo/observability/log", async () => {
  const { logModuleMock } = await import(
    "@/__tests__/support/desktop/components/sync/service.test-mocks"
  );
  return logModuleMock();
});

vi.mock("@repo/observability/telemetry/metrics", async () => {
  const { telemetryModuleMock } = await import(
    "@/__tests__/support/desktop/components/sync/service.test-mocks"
  );
  return telemetryModuleMock();
});

vi.mock("@/app/agent-sessions/service/component-invocations", async () => {
  const { componentInvocationsModuleMock } = await import(
    "@/__tests__/support/desktop/components/sync/service.test-mocks"
  );
  return componentInvocationsModuleMock();
});

vi.mock("@/app/definition-registry/service", async () => {
  const { definitionRegistryModuleMock } = await import(
    "@/__tests__/support/desktop/components/sync/service.test-mocks"
  );
  return definitionRegistryModuleMock();
});

vi.mock("@/app/search/search-index-service", async (importOriginal) => {
  const { searchIndexModuleMock } = await import(
    "@/__tests__/support/desktop/components/sync/service.test-mocks"
  );
  return searchIndexModuleMock(
    await importOriginal<typeof import("@/app/search/search-index-service")>()
  );
});

import {
  buildComponent,
  buildInput,
  COMPUTE_TARGET_ID,
  installOwnedTarget,
  ORG_ID,
  USER_ID,
} from "@/__tests__/support/desktop/components/sync/service.test-harness";
import { mocks } from "@/__tests__/support/desktop/components/sync/service.test-mocks";
import { agentComponentProjection } from "@/app/search/search-index-service";
import {
  INDEX_KEY_MAX_BYTES,
  INDEX_KEY_PROJECTED_METRIC,
  projectIndexKey,
} from "@/lib/index-key-projection";
import { componentIndexKeyProjectionGate } from "./component-index-key-telemetry";
import { desktopComponentsSyncService } from "./service";

describe("desktopComponentsSyncService.sync", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    componentIndexKeyProjectionGate.clear();
  });

  it("returns Result.err(Status.Forbidden) when the compute target is not owned (gate before any write)", async () => {
    mocks.findOwnedDeviceById.mockResolvedValue(null);

    const result = await desktopComponentsSyncService.sync(
      buildInput([buildComponent()])
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBe(Status.Forbidden);
    }
    expect(mocks.withDb).not.toHaveBeenCalled();
    expect(mocks.upsert).not.toHaveBeenCalled();
    expect(mocks.relinkActiveForComputeTarget).not.toHaveBeenCalled();
  });

  it("passes the ownership gate args (id, org, user) straight through", async () => {
    installOwnedTarget();

    await desktopComponentsSyncService.sync(buildInput([buildComponent()]));

    expect(mocks.findOwnedDeviceById).toHaveBeenCalledWith(
      COMPUTE_TARGET_ID,
      ORG_ID,
      USER_ID
    );
  });

  it("upserts each component keyed by (computeTargetId, componentKind, externalComponentId)", async () => {
    installOwnedTarget();

    const result = await desktopComponentsSyncService.sync(
      buildInput([buildComponent()])
    );

    expect(result.ok).toBe(true);
    expect(mocks.upsert).toHaveBeenCalledTimes(1);
    const args = mocks.upsert.mock.calls[0]?.[0];
    expect(args?.where).toEqual({
      computeTargetId_componentKind_externalComponentId: {
        computeTargetId: COMPUTE_TARGET_ID,
        componentKind: "skill",
        externalComponentId: "skill::my-skill",
      },
    });
  });

  it("maps the create payload fields and parses ISO dates into Date instances", async () => {
    installOwnedTarget();

    await desktopComponentsSyncService.sync(buildInput([buildComponent()]));

    const create = mocks.upsert.mock.calls[0]?.[0]?.create;
    expect(create).toMatchObject({
      organizationId: ORG_ID,
      computeTargetId: COMPUTE_TARGET_ID,
      componentKind: "skill",
      externalComponentId: "skill::my-skill",
      harness: "claude",
      name: "My Skill",
      componentKey: "my-skill",
    });
    expect(create?.firstSeenAt).toBeInstanceOf(Date);
    expect(create?.firstSeenAt?.toISOString()).toBe("2026-01-01T00:00:00.000Z");
    expect(create?.lastSeenAt).toBeInstanceOf(Date);
    expect(create?.lastSeenAt?.toISOString()).toBe("2026-01-10T00:00:00.000Z");
    expect(create?.uninstalledAt).toBeNull();
  });

  it("AC-007: create defaults resolvedState to 'unresolved'; update omits it when the desktop does not send one", async () => {
    installOwnedTarget();

    await desktopComponentsSyncService.sync(buildInput([buildComponent()]));
    expect(mocks.upsert).toHaveBeenCalledTimes(1);
    const call = mocks.upsert.mock.calls[0]?.[0];
    expect(call?.create?.resolvedState).toBe("unresolved");
    expect(call?.update).toBeDefined();
    expect(call?.update?.resolvedState).toBeUndefined();
  });

  it("AC-007: a desktop-sent resolvedState is written on both create and update", async () => {
    installOwnedTarget();

    await desktopComponentsSyncService.sync(
      buildInput([buildComponent({ resolvedState: "resolved" })])
    );
    const call = mocks.upsert.mock.calls[0]?.[0];
    expect(call?.create?.resolvedState).toBe("resolved");
    expect(call?.update?.resolvedState).toBe("resolved");
  });

  it("parses a null/undefined date field to null (parseDateField)", async () => {
    installOwnedTarget();

    await desktopComponentsSyncService.sync(
      buildInput([buildComponent({ firstSeenAt: null, lastSeenAt: undefined })])
    );

    const create = mocks.upsert.mock.calls[0]?.[0]?.create;
    expect(create?.firstSeenAt).toBeNull();
    expect(create?.lastSeenAt).toBeNull();
  });

  it("never puts organizationId or computeTargetId in the update payload (identity is fixed at create)", async () => {
    installOwnedTarget();

    await desktopComponentsSyncService.sync(buildInput([buildComponent()]));

    const update = mocks.upsert.mock.calls[0]?.[0]?.update;
    expect(update).toBeDefined();
    expect(update).not.toHaveProperty("organizationId");
    expect(update).not.toHaveProperty("computeTargetId");
    expect(update?.lastSeenAt).toBeInstanceOf(Date);
  });

  it("leaves uninstalledAt untouched on the update path when the field is omitted (preserves a tombstone)", async () => {
    installOwnedTarget();

    const { uninstalledAt: _omit, ...withoutUninstalled } = buildComponent();
    await desktopComponentsSyncService.sync(
      buildInput([withoutUninstalled as never])
    );

    expect(mocks.upsert).toHaveBeenCalledTimes(1);
    const update = mocks.upsert.mock.calls[0]?.[0]?.update;
    expect(update).toBeDefined();
    expect(update?.uninstalledAt).toBeUndefined();
  });

  it("clears uninstalledAt on the update path only for an explicit null", async () => {
    installOwnedTarget();

    await desktopComponentsSyncService.sync(
      buildInput([buildComponent({ uninstalledAt: null })])
    );

    const update = mocks.upsert.mock.calls[0]?.[0]?.update;
    expect(update?.uninstalledAt).toBeNull();
  });

  it("sets uninstalledAt on the update path for an explicit date (tombstone)", async () => {
    installOwnedTarget();

    await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({ uninstalledAt: "2026-03-01T00:00:00.000Z" }),
      ])
    );

    const update = mocks.upsert.mock.calls[0]?.[0]?.update;
    expect(update?.uninstalledAt).toEqual(new Date("2026-03-01T00:00:00.000Z"));
  });

  it("issues one upsert per component in the batch", async () => {
    installOwnedTarget();

    await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({ externalId: "skill::a", componentKey: "a" }),
        buildComponent({
          externalId: "command::b",
          componentKind: "command",
          componentKey: "b",
        }),
        buildComponent({
          externalId: "mcp::c",
          componentKind: "mcp",
          componentKey: "c",
        }),
      ])
    );

    expect(mocks.upsert).toHaveBeenCalledTimes(3);
    const kinds = mocks.upsert.mock.calls.map(
      (call) =>
        call[0]?.where?.computeTargetId_componentKind_externalComponentId
          ?.componentKind
    );
    expect(kinds).toEqual(["skill", "command", "mcp"]);
  });

  it("keys every upsert on the ownership-verified device target, isolating it from cloud-sentinel rows", async () => {
    installOwnedTarget();

    await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({
          externalId: "cloud:agent:legacy-1",
          componentKind: "subagent",
          componentKey: "reviewer",
        }),
      ])
    );

    const key =
      mocks.upsert.mock.calls[0]?.[0]?.where
        ?.computeTargetId_componentKind_externalComponentId;
    expect(key?.computeTargetId).toBe(COMPUTE_TARGET_ID);
    expect(mocks.upsert.mock.calls[0]?.[0]?.create?.computeTargetId).toBe(
      COMPUTE_TARGET_ID
    );
  });

  it("infers the version row's format from installPath (real extension wins)", async () => {
    installOwnedTarget();

    await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({
          componentKind: "hook",
          installPath: ".claude/hooks/guard.sh",
          content: "#!/bin/bash\necho hi",
          contentHash: "hash-hook-1",
        }),
      ])
    );

    expect(mocks.versionUpsert.mock.calls[0]?.[0]?.create?.format).toBe("sh");
  });

  it("falls back to the kind's conventional format when installPath carries no extension", async () => {
    installOwnedTarget();

    await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({
          componentKind: "mcp",
          installPath: null,
          content: '{"mcpServers":{}}',
          contentHash: "hash-mcp-1",
        }),
      ])
    );

    expect(mocks.versionUpsert.mock.calls[0]?.[0]?.create?.format).toBe("json");
  });

  it("sets format on create only, never on the version update payload", async () => {
    installOwnedTarget();

    await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({
          content: "# My Skill",
          contentHash: "hash-skill-1",
        }),
      ])
    );

    expect(mocks.versionUpsert.mock.calls[0]?.[0]?.update).not.toHaveProperty(
      "format"
    );
    expect(mocks.versionUpsert.mock.calls[0]?.[0]?.update).toEqual({});
  });

  it("bounds concurrent upserts so a large inventory can't exhaust the connection pool", async () => {
    installOwnedTarget();

    let inFlight = 0;
    let peakInFlight = 0;
    mocks.upsert.mockImplementation(async () => {
      inFlight += 1;
      peakInFlight = Math.max(peakInFlight, inFlight);
      await Promise.resolve();
      await Promise.resolve();
      inFlight -= 1;
      return {};
    });
    const componentCount = DB_FANOUT_MAX_CONCURRENCY * 2 + 2;
    const components = Array.from({ length: componentCount }, (_, i) =>
      buildComponent({ externalId: `skill::c${i}`, componentKey: `c${i}` })
    );

    await desktopComponentsSyncService.sync(buildInput(components));

    expect(mocks.upsert).toHaveBeenCalledTimes(componentCount);
    expect(peakInFlight).toBeLessThanOrEqual(DB_FANOUT_MAX_CONCURRENCY);
  });

  it("registers a DefinitionVersion for a content-bearing component and stamps definitionVersionId onto the version row", async () => {
    installOwnedTarget();

    await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({
          content: "# My Skill",
          contentHash: "hash-skill-1",
          installPath: ".claude/skills/my-skill/SKILL.md",
          scannedAt: "2026-01-11T00:00:00.000Z",
        }),
      ])
    );

    expect(mocks.registerDefinitionVersion).toHaveBeenCalledTimes(1);
    const [tx, regArgs] = mocks.registerDefinitionVersion.mock.calls[0] ?? [];
    expect(tx).toBeDefined();
    expect(regArgs).toMatchObject({
      organizationId: ORG_ID,
      componentKind: "skill",
      content: "# My Skill",
      computeTargetId: COMPUTE_TARGET_ID,
      installPath: ".claude/skills/my-skill/SKILL.md",
      accessState: "accessible",
    });
    expect(regArgs).not.toHaveProperty("editorUserId");
    expect(regArgs?.observedAt).toBeInstanceOf(Date);
    expect(regArgs?.observedAt?.toISOString()).toBe("2026-01-11T00:00:00.000Z");

    expect(mocks.versionUpdate).toHaveBeenCalledTimes(1);
    const updateArgs = mocks.versionUpdate.mock.calls[0]?.[0];
    expect(updateArgs?.where).toEqual({
      organizationId_componentKind_componentKey_source_contentHash: {
        organizationId: ORG_ID,
        componentKind: "skill",
        componentKey: "my-skill",
        source: "",
        contentHash: "hash-skill-1",
      },
    });
    expect(updateArgs?.data).toEqual({
      definitionVersionId: "definition-version-1",
    });
  });

  it("fingerprints an over-long kind RAW while storing it projected", async () => {
    installOwnedTarget();
    const overLongKind = `skill-${"k".repeat(1024)}`;

    await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({
          componentKind: overLongKind,
          content: "# My Skill",
          contentHash: "hash-skill-1",
        }),
      ])
    );

    const regArgs = mocks.registerDefinitionVersion.mock.calls[0]?.[1];
    expect(regArgs?.componentKind).toBe(overLongKind);
    expect(regArgs?.storedComponentKind).not.toBe(overLongKind);
    expect(
      Buffer.byteLength(regArgs?.storedComponentKind ?? "", "utf8")
    ).toBeLessThanOrEqual(INDEX_KEY_MAX_BYTES);
  });

  it("passes one spelling for a kind that fits", async () => {
    installOwnedTarget();

    await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({ content: "# My Skill", contentHash: "hash-skill-1" }),
      ])
    );

    const regArgs = mocks.registerDefinitionVersion.mock.calls[0]?.[1];
    expect(regArgs?.componentKind).toBe("skill");
    expect(regArgs?.storedComponentKind).toBe("skill");
  });

  it("stamps the F1 link on the tuple the version upsert wrote, for a component stored under a legacy RAW identity", async () => {
    installOwnedTarget();
    const overBudgetKind = "k".repeat(INDEX_KEY_MAX_BYTES + 1);
    mocks.componentFindUnique.mockImplementation(
      (args: {
        where: {
          computeTargetId_componentKind_externalComponentId: {
            componentKind: string;
          };
        };
      }) =>
        Promise.resolve(
          args.where.computeTargetId_componentKind_externalComponentId
            .componentKind === overBudgetKind
            ? {
                componentKind: overBudgetKind,
                externalComponentId: "skill::my-skill",
                componentKey: "my-skill",
              }
            : null
        )
    );

    await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({
          componentKind: overBudgetKind,
          content: "# My Skill",
          contentHash: "hash-skill-1",
        }),
      ])
    );

    const upsertWhere =
      mocks.versionUpsert.mock.calls[0]?.[0]?.where
        .organizationId_componentKind_componentKey_source_contentHash;
    const updateWhere =
      mocks.versionUpdate.mock.calls[0]?.[0]?.where
        .organizationId_componentKind_componentKey_source_contentHash;

    expect(mocks.versionUpsert).toHaveBeenCalledTimes(1);
    expect(mocks.versionUpdate).toHaveBeenCalledTimes(1);
    expect(updateWhere).toEqual(upsertWhere);
    expect(updateWhere?.componentKind).toBe(overBudgetKind);
    expect(projectIndexKey(overBudgetKind).value).not.toBe(overBudgetKind);
  });

  it("forwards an inaccessible accessState from the payload to the registry writer (AC-5)", async () => {
    installOwnedTarget();

    await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({
          content: "# Private",
          contentHash: "hash-priv-1",
          accessState: "inaccessible",
        }),
      ])
    );

    expect(mocks.registerDefinitionVersion.mock.calls[0]?.[1]).toMatchObject({
      accessState: "inaccessible",
    });
  });

  it("does NOT register a version or stamp a link for a content-less component (older client stays unresolved)", async () => {
    installOwnedTarget();

    await desktopComponentsSyncService.sync(
      buildInput([buildComponent({ content: null, contentHash: null })])
    );

    expect(mocks.registerDefinitionVersion).not.toHaveBeenCalled();
    expect(mocks.versionUpdate).not.toHaveBeenCalled();
    expect(mocks.upsert).toHaveBeenCalledTimes(1);
  });

  it("keys the stamp on componentKey, falling back to externalId when componentKey is absent", async () => {
    installOwnedTarget();

    await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({
          externalId: "skill::fallback",
          componentKey: null,
          content: "# Fallback",
          contentHash: "hash-fallback-1",
        }),
      ])
    );

    const key =
      mocks.versionUpdate.mock.calls[0]?.[0]?.where
        ?.organizationId_componentKind_componentKey_source_contentHash;
    expect(key?.componentKey).toBe("skill::fallback");
  });

  it("runs one set-based late-arrival invocation relink after inventory is durable", async () => {
    installOwnedTarget();

    const result = await desktopComponentsSyncService.sync(
      buildInput([buildComponent()])
    );

    expect(result.ok).toBe(true);
    expect(mocks.relinkActiveForComputeTarget).toHaveBeenCalledTimes(1);
    expect(mocks.relinkActiveForComputeTarget).toHaveBeenCalledWith({
      organizationId: ORG_ID,
      computeTargetId: COMPUTE_TARGET_ID,
    });
  });

  it("keeps authoritative inventory sync successful when late relink fails", async () => {
    installOwnedTarget();
    mocks.relinkActiveForComputeTarget.mockRejectedValueOnce(
      new Error("relink unavailable")
    );

    const result = await desktopComponentsSyncService.sync(
      buildInput([buildComponent()])
    );

    expect(result).toEqual({ ok: true, value: { synced: true } });
    expect(mocks.logWarn).toHaveBeenCalledWith(
      "Late agent component invocation relink failed",
      expect.objectContaining({
        organizationId: ORG_ID,
        computeTargetId: COMPUTE_TARGET_ID,
      })
    );
  });

  it("indexes each installed component into unified search after the upsert commits", async () => {
    installOwnedTarget();

    const result = await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({
          externalId: "skill::my-skill",
          componentKind: "skill",
          name: "My Skill",
          componentKey: "my-skill",
          description: "does a thing",
          contentHash:
            "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
        }),
      ])
    );

    expect(result.ok).toBe(true);
    expect(mocks.indexManyAfterCommit).toHaveBeenCalledTimes(1);
    expect(mocks.removeManyAfterCommit).toHaveBeenCalledWith([]);
    expect(mocks.indexManyAfterCommit).toHaveBeenCalledWith([
      agentComponentProjection({
        id: "ac-1",
        organizationId: ORG_ID,
        componentKind: "skill",
        name: "My Skill",
        componentKey: "my-skill",
        externalComponentId: "skill::my-skill",
        description: "does a thing",
        updatedAt: new Date("2026-02-01T00:00:00.000Z"),
        contentHash:
          "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
      }),
    ]);
    expect(mocks.indexManyAfterCommit.mock.calls[0]?.[0]?.[0]?.slug).toBe(
      "skill::0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
    );
  });

  it("removes an uninstalled component from unified search instead of indexing it", async () => {
    installOwnedTarget();

    await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({
          externalId: "skill::gone",
          componentKind: "skill",
          uninstalledAt: "2026-02-02T00:00:00.000Z",
        }),
      ])
    );

    expect(mocks.indexManyAfterCommit).toHaveBeenCalledWith([]);
    expect(mocks.removeManyAfterCommit).toHaveBeenCalledWith([
      {
        organizationId: ORG_ID,
        entityType: SearchEntityType.AgentComponent,
        entityId: "ac-1",
      },
    ]);
  });

  it("indexes only the installed components in a mixed install/uninstall batch", async () => {
    installOwnedTarget();

    await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({
          externalId: "skill::older",
          componentKey: "shared",
          name: "older",
        }),
        buildComponent({
          externalId: "skill::b",
          componentKey: "b",
          name: "b",
          uninstalledAt: "2026-02-02T00:00:00.000Z",
        }),
        buildComponent({
          externalId: "skill::newer",
          componentKey: "shared",
          name: "newer",
        }),
      ])
    );

    expect(mocks.indexManyAfterCommit).toHaveBeenCalledTimes(1);
    expect(mocks.removeManyAfterCommit).toHaveBeenCalledTimes(1);
    const indexedBatch = mocks.indexManyAfterCommit.mock.calls[0][0] as Array<{
      title: string;
    }>;
    const removedBatch = mocks.removeManyAfterCommit.mock.calls[0][0] as Array<{
      entityType: string;
    }>;
    expect(indexedBatch).toHaveLength(1);
    expect(indexedBatch[0]).toMatchObject({
      entityId: "ac-3",
      title: "newer",
      updatedAt: new Date("2026-02-02T00:00:00.000Z"),
    });
    expect(removedBatch).toHaveLength(1);
    expect(removedBatch[0].entityType).toBe(SearchEntityType.AgentComponent);
  });

  it("drops a skewed client's phantom command when a resolved skill sibling is already stored", async () => {
    installOwnedTarget();
    mocks.componentFindMany.mockResolvedValue([{ componentKey: "review" }]);

    await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({
          externalId: "/review",
          componentKind: "command",
          componentKey: "/review",
          name: "/review",
          content: null,
          resolvedState: "unresolved",
        }),
      ])
    );

    expect(mocks.componentFindMany).toHaveBeenCalledWith({
      where: {
        computeTargetId: COMPUTE_TARGET_ID,
        componentKind: "skill",
        resolvedState: "resolved",
        componentKey: { in: ["review"] },
      },
      select: { componentKey: true },
    });
    expect(mocks.upsert).not.toHaveBeenCalled();
    expect(mocks.indexManyAfterCommit).toHaveBeenCalledWith([]);
  });

  it("drops the phantom command when its resolved skill sibling rides in the same payload", async () => {
    installOwnedTarget();

    await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({
          externalId: "skill::review",
          componentKind: "skill",
          componentKey: "review",
          name: "review",
          resolvedState: "resolved",
        }),
        buildComponent({
          externalId: "/review",
          componentKind: "command",
          componentKey: "/review",
          name: "/review",
          resolvedState: "unresolved",
        }),
      ])
    );

    expect(mocks.upsert).toHaveBeenCalledTimes(1);
    expect(
      mocks.upsert.mock.calls[0][0].where
        .computeTargetId_componentKind_externalComponentId.externalComponentId
    ).toBe("skill::review");
  });

  it("ingests a genuine command with no skill sibling untouched", async () => {
    installOwnedTarget();

    await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({
          externalId: "/deploy",
          componentKind: "command",
          componentKey: "/deploy",
          name: "/deploy",
          resolvedState: "unresolved",
        }),
      ])
    );

    expect(mocks.upsert).toHaveBeenCalledTimes(1);
    expect(
      mocks.upsert.mock.calls[0][0].where
        .computeTargetId_componentKind_externalComponentId.externalComponentId
    ).toBe("/deploy");
  });

  it("skips the guard's lookup entirely when the payload carries no slash-keyed unresolved command", async () => {
    installOwnedTarget();

    await desktopComponentsSyncService.sync(buildInput([buildComponent()]));

    expect(mocks.componentFindMany).not.toHaveBeenCalled();
    expect(mocks.upsert).toHaveBeenCalledTimes(1);
  });
});

describe("desktopComponentsSyncService.sync — projected index keys (ISS-8069)", () => {
  const OVER_LIMIT_HASH = Array.from(
    { length: 128 },
    (_, index) => `${index.toString(36)}f3a91c7e5b2d08`
  ).join("");

  beforeEach(() => {
    vi.clearAllMocks();
    componentIndexKeyProjectionGate.clear();
    installOwnedTarget();
  });

  it("reports the bound keys once for the request rather than absorbing them", async () => {
    await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({ contentHash: OVER_LIMIT_HASH, content: "# body" }),
      ])
    );

    const emissions = mocks.emitTelemetryMetric.mock.calls
      .map(([arg]) => arg)
      .filter((arg) => arg?.metric === INDEX_KEY_PROJECTED_METRIC);

    expect(emissions).toEqual([
      {
        metric: INDEX_KEY_PROJECTED_METRIC,
        organizationId: ORG_ID,
        computeTargetId: COMPUTE_TARGET_ID,
        count: 1,
      },
    ]);
  });

  it("reports a later batch's bound keys rather than inheriting the previous case's window", async () => {
    await desktopComponentsSyncService.sync(
      buildInput([
        buildComponent({
          contentHash: `${OVER_LIMIT_HASH}5e0d7a2b91c4f6`,
          content: "# body",
        }),
      ])
    );

    const emissions = mocks.emitTelemetryMetric.mock.calls
      .map(([arg]) => arg)
      .filter((arg) => arg?.metric === INDEX_KEY_PROJECTED_METRIC);

    expect(emissions).toEqual([
      {
        metric: INDEX_KEY_PROJECTED_METRIC,
        organizationId: ORG_ID,
        computeTargetId: COMPUTE_TARGET_ID,
        count: 1,
      },
    ]);
  });

  it("stays silent for an inventory whose keys all fit", async () => {
    await desktopComponentsSyncService.sync(
      buildInput([buildComponent({ contentHash: "abc123", content: "# body" })])
    );

    expect(
      mocks.emitTelemetryMetric.mock.calls
        .map(([arg]) => arg)
        .filter((arg) => arg?.metric === INDEX_KEY_PROJECTED_METRIC)
    ).toEqual([]);
  });
});
