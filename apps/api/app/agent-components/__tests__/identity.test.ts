import {
  AgentComponentKind,
  SourceType,
} from "@repo/api/src/types/agent-component";
import {
  encodeComponentSlug,
  fingerprintIdentityKey,
  resolveVersionFingerprint,
  shortFingerprint,
  usageVersionIdentityKey,
} from "@repo/api/src/types/agent-component-analytics";
import { describe, expect, it } from "vitest";
import {
  buildInventorySlugById,
  displaySource,
  foldFkUsageIntoMerged,
  foldOrphanUsageIntoMerged,
  mergeComponentRows,
  type OrphanUsageRow,
  resolveDetailSourceProjection,
  resolveDetailSourceType,
  resolveMergedSource,
  resolveMergedSourceType,
  resolveOrphanSourceType,
  type UsageGroupRow,
} from "../identity";
import { inventoryRow, orphanUsage } from "./identity-test-fixtures";

const HASH_A =
  "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const HASH_B =
  "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const DEF_A =
  "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc";

function usageGroup(overrides: Partial<UsageGroupRow>): UsageGroupRow {
  return {
    agentComponentId: overrides.agentComponentId ?? "row-1",
    componentKind: overrides.componentKind ?? null,
    componentKey: overrides.componentKey ?? null,
    agentSessionId: overrides.agentSessionId ?? "session-1",
    gitBranch: overrides.gitBranch ?? "",
    harness: overrides.harness ?? "claude",
    componentVersionHash: overrides.componentVersionHash ?? null,
    definitionHash: overrides.definitionHash ?? null,
    _sum: overrides._sum ?? { invocationCount: 1, errorCount: 0 },
    _max: overrides._max ?? {
      lastInvokedAt: new Date("2026-01-06T00:00:00.000Z"),
    },
  };
}

const SLUG = encodeComponentSlug("skill", "code-review", "code-review");

describe("fingerprintIdentityKey", () => {
  it("appends the fingerprint when present and stays name-only when absent", () => {
    expect(fingerprintIdentityKey("skill::code-review", HASH_A)).toBe(
      `skill::code-review@${HASH_A}`
    );
    expect(fingerprintIdentityKey("skill::code-review", null)).toBe(
      "skill::code-review"
    );
  });
});

describe("resolveVersionFingerprint", () => {
  it("prefers the linked definitionHash over the coarse contentHash", () => {
    expect(resolveVersionFingerprint(HASH_A, HASH_B)).toBe(HASH_B);
    expect(resolveVersionFingerprint(HASH_A, null)).toBe(HASH_A);
    expect(resolveVersionFingerprint(null, null)).toBeNull();
  });
});

describe("usageVersionIdentityKey", () => {
  it("keys usage on the linked definitionHash, else the coarse hash, else name-only", () => {
    expect(usageVersionIdentityKey(SLUG, HASH_A, DEF_A)).toBe(
      fingerprintIdentityKey(SLUG, DEF_A)
    );
    expect(usageVersionIdentityKey(SLUG, HASH_A, null)).toBe(
      fingerprintIdentityKey(SLUG, HASH_A)
    );
    expect(usageVersionIdentityKey(SLUG, null, null)).toBe(SLUG);
  });
});

describe("shortFingerprint", () => {
  it("returns the first 8 hex chars, or null for a hash-less row", () => {
    expect(shortFingerprint(HASH_A)).toBe("aaaaaaaa");
    expect(shortFingerprint(null)).toBeNull();
  });
});

describe("mergeComponentRows — fingerprint identity", () => {
  it("splits two same-named components with different content hashes into two versioned rows", () => {
    const rows = [
      inventoryRow({ id: "row-a", contentHash: HASH_A }),
      inventoryRow({
        id: "row-b",
        contentHash: HASH_B,
        computeTargetId: "target-2",
      }),
    ];

    const merged = mergeComponentRows(rows);

    expect(merged.size).toBe(2);
    const entryA = merged.get(fingerprintIdentityKey(SLUG, HASH_A));
    const entryB = merged.get(fingerprintIdentityKey(SLUG, HASH_B));
    expect(entryA?.versionFingerprint).toBe(HASH_A);
    expect(entryB?.versionFingerprint).toBe(HASH_B);
    expect(entryA?.slug).toBe(entryB?.slug);
    expect(entryA?.versionFingerprint).not.toBe(entryB?.versionFingerprint);
    expect(entryA?.routableKey).toBe(`skill::${HASH_A}`);
    expect(entryB?.routableKey).toBe(`skill::${HASH_B}`);
    expect(entryA?.routableKey).not.toBe(entryB?.routableKey);
  });

  it("FEA-4335: a hash-less row falls the routable key back to the name-level slug (skew-safe)", () => {
    const merged = mergeComponentRows([
      inventoryRow({ id: "row-a", contentHash: null }),
    ]);
    const [entry] = [...merged.values()];
    expect(entry.versionFingerprint).toBeNull();
    expect(entry.routableKey).toBe(SLUG);
  });

  it("seeds the bucket on the linked definitionHash, preferring it over contentHash", () => {
    const rows = [
      inventoryRow({ id: "row-a", contentHash: HASH_A, definitionHash: DEF_A }),
    ];

    const merged = mergeComponentRows(rows);

    expect(merged.size).toBe(1);
    expect(merged.get(fingerprintIdentityKey(SLUG, DEF_A))).toBeDefined();
    expect(merged.get(fingerprintIdentityKey(SLUG, HASH_A))).toBeUndefined();
    const [entry] = [...merged.values()];
    expect(entry.versionFingerprint).toBe(DEF_A);
  });

  it("dedupes the same version observed on two devices into one row folding both compute targets", () => {
    const rows = [
      inventoryRow({ id: "row-a", contentHash: HASH_A, computeTargetId: "t1" }),
      inventoryRow({ id: "row-b", contentHash: HASH_A, computeTargetId: "t2" }),
    ];

    const merged = mergeComponentRows(rows);

    expect(merged.size).toBe(1);
    const [entry] = [...merged.values()];
    expect(entry.versionFingerprint).toBe(HASH_A);
    expect([...entry.computeTargetIds].sort()).toEqual(["t1", "t2"]);
  });

  it("renders a hash-less legacy row exactly once under the name-only identity (skew-safe), with no fingerprint", () => {
    const rows = [
      inventoryRow({ id: "row-a", contentHash: null, computeTargetId: "t1" }),
      inventoryRow({ id: "row-b", contentHash: null, computeTargetId: "t2" }),
    ];

    const merged = mergeComponentRows(rows);

    expect(merged.size).toBe(1);
    const entry = merged.get(fingerprintIdentityKey(SLUG, null));
    expect(entry?.versionFingerprint).toBeNull();
    expect([...(entry?.computeTargetIds ?? [])].sort()).toEqual(["t1", "t2"]);
  });

  it("keeps a hash-less row separate from a fingerprinted row of the same name", () => {
    const rows = [
      inventoryRow({ id: "row-legacy", contentHash: null }),
      inventoryRow({ id: "row-hashed", contentHash: HASH_A }),
    ];

    const merged = mergeComponentRows(rows);

    expect(merged.size).toBe(2);
  });
});

describe("buildInventorySlugById", () => {
  it("maps each inventory row id to its name-level slug", () => {
    const slugById = buildInventorySlugById([
      inventoryRow({ id: "row-a", contentHash: HASH_A }),
      inventoryRow({ id: "row-b", contentHash: HASH_B }),
    ]);
    expect(slugById.get("row-a")).toBe(SLUG);
    expect(slugById.get("row-b")).toBe(SLUG);
  });
});

describe("foldFkUsageIntoMerged — version-keyed FK attribution (whitlockk)", () => {
  it("attributes FK usage by its OWN carried hash, not the inventory row currently holding the FK", () => {
    const rows = [
      inventoryRow({ id: "row-a", contentHash: HASH_A }),
      inventoryRow({
        id: "row-b",
        contentHash: HASH_B,
        computeTargetId: "t2",
      }),
    ];
    const merged = mergeComponentRows(rows);
    const slugById = buildInventorySlugById(rows);

    const usageByComponentId = new Map<string, UsageGroupRow[]>([
      [
        "row-b",
        [
          usageGroup({
            agentComponentId: "row-b",
            agentSessionId: "old-session",
            componentVersionHash: HASH_A,
            _sum: { invocationCount: 5, errorCount: 0 },
          }),
        ],
      ],
    ]);

    foldFkUsageIntoMerged(merged, slugById, usageByComponentId);

    expect(
      merged.get(fingerprintIdentityKey(SLUG, HASH_A))?.totalInvocations
    ).toBe(5);
    expect(
      merged.get(fingerprintIdentityKey(SLUG, HASH_B))?.totalInvocations
    ).toBe(0);
  });

  it("prefers the linked definitionHash so FK usage lands in the same bucket inventory seeded", () => {
    const rows = [
      inventoryRow({ id: "row-a", contentHash: HASH_A, definitionHash: DEF_A }),
    ];
    const merged = mergeComponentRows(rows);
    const slugById = buildInventorySlugById(rows);

    const usageByComponentId = new Map<string, UsageGroupRow[]>([
      [
        "row-a",
        [
          usageGroup({
            agentComponentId: "row-a",
            componentVersionHash: HASH_A,
            definitionHash: DEF_A,
            _sum: { invocationCount: 4, errorCount: 0 },
          }),
        ],
      ],
    ]);

    foldFkUsageIntoMerged(merged, slugById, usageByComponentId);

    expect(merged.size).toBe(1);
    expect(
      merged.get(fingerprintIdentityKey(SLUG, DEF_A))?.totalInvocations
    ).toBe(4);
  });

  it("folds hash-less FK usage into the name-level bucket (skew-safe)", () => {
    const rows = [inventoryRow({ id: "row-a", contentHash: null })];
    const merged = mergeComponentRows(rows);
    const slugById = buildInventorySlugById(rows);

    const usageByComponentId = new Map<string, UsageGroupRow[]>([
      [
        "row-a",
        [
          usageGroup({
            agentComponentId: "row-a",
            componentVersionHash: null,
            _sum: { invocationCount: 2, errorCount: 0 },
          }),
        ],
      ],
    ]);

    foldFkUsageIntoMerged(merged, slugById, usageByComponentId);

    expect(merged.size).toBe(1);
    expect(merged.get(SLUG)?.totalInvocations).toBe(2);
  });

  it("ISS-4630: attributes FK usage by its OWN (kind, key), not the FK'd inventory row's slug", () => {
    const rows = [inventoryRow({ id: "row-a", contentHash: null })];
    const merged = mergeComponentRows(rows);
    const slugById = buildInventorySlugById(rows);
    const otherSlug = encodeComponentSlug(
      "skill",
      "other-skill",
      "other-skill"
    );

    const usageByComponentId = new Map<string, UsageGroupRow[]>([
      [
        "row-a",
        [
          usageGroup({
            agentComponentId: "row-a",
            componentKind: "skill",
            componentKey: "other-skill",
            componentVersionHash: null,
            _sum: { invocationCount: 6, errorCount: 0 },
          }),
        ],
      ],
    ]);

    foldFkUsageIntoMerged(merged, slugById, usageByComponentId);

    expect(merged.get(otherSlug)?.totalInvocations).toBe(6);
    expect(merged.get(SLUG)?.totalInvocations ?? 0).toBe(0);
  });

  it("ISS-4630: attributes FK usage whose inventory row is OUTSIDE the working set (no slugById entry) by its own (kind, key)", () => {
    const rows = [inventoryRow({ id: "row-a", contentHash: null })];
    const merged = mergeComponentRows(rows);
    const slugById = buildInventorySlugById(rows);

    const usageByComponentId = new Map<string, UsageGroupRow[]>([
      [
        "row-uninstalled",
        [
          usageGroup({
            agentComponentId: "row-uninstalled",
            componentKind: "skill",
            componentKey: "code-review",
            componentVersionHash: null,
            _sum: { invocationCount: 3, errorCount: 0 },
          }),
        ],
      ],
    ]);

    foldFkUsageIntoMerged(merged, slugById, usageByComponentId);

    expect(merged.get(SLUG)?.totalInvocations).toBe(3);
  });

  it("ISS-4630: falls back to the FK'd inventory row's slug when the usage group carries no own (kind, key)", () => {
    const rows = [inventoryRow({ id: "row-a", contentHash: null })];
    const merged = mergeComponentRows(rows);
    const slugById = buildInventorySlugById(rows);

    const usageByComponentId = new Map<string, UsageGroupRow[]>([
      [
        "row-a",
        [
          usageGroup({
            agentComponentId: "row-a",
            componentKind: null,
            componentKey: null,
            componentVersionHash: null,
            _sum: { invocationCount: 4, errorCount: 0 },
          }),
        ],
      ],
    ]);

    foldFkUsageIntoMerged(merged, slugById, usageByComponentId);

    expect(merged.get(SLUG)?.totalInvocations).toBe(4);
  });
});

describe("foldOrphanUsageIntoMerged — version-keyed orphan attribution (whitlockk)", () => {
  it("folds orphan usage carrying a hash into the MATCHING version bucket, not an arbitrary or unversioned one", () => {
    const merged = mergeComponentRows([
      inventoryRow({ id: "row-a", contentHash: HASH_A }),
      inventoryRow({
        id: "row-b",
        contentHash: HASH_B,
        computeTargetId: "target-2",
      }),
    ]);
    expect(merged.size).toBe(2);

    foldOrphanUsageIntoMerged(merged, [
      orphanUsage({ invocationCount: 3, componentVersionHash: HASH_A }),
    ]);

    expect(merged.size).toBe(2);
    expect(
      merged.get(fingerprintIdentityKey(SLUG, HASH_A))?.totalInvocations
    ).toBe(3);
    expect(
      merged.get(fingerprintIdentityKey(SLUG, HASH_B))?.totalInvocations
    ).toBe(0);
  });

  it("prefers the orphan's linked definitionHash over its coarse hash", () => {
    const merged = mergeComponentRows([
      inventoryRow({ id: "row-a", contentHash: HASH_A, definitionHash: DEF_A }),
    ]);

    foldOrphanUsageIntoMerged(merged, [
      orphanUsage({
        invocationCount: 2,
        componentVersionHash: HASH_A,
        definitionHash: DEF_A,
      }),
    ]);

    expect(merged.size).toBe(1);
    expect(
      merged.get(fingerprintIdentityKey(SLUG, DEF_A))?.totalInvocations
    ).toBe(2);
  });

  it("keeps hash-less orphan usage on the name-level bucket (skew-safe), deterministic regardless of inventory ordering", () => {
    const forward = mergeComponentRows([
      inventoryRow({ id: "row-a", contentHash: HASH_A }),
      inventoryRow({ id: "row-b", contentHash: HASH_B, computeTargetId: "t2" }),
    ]);
    const reverse = mergeComponentRows([
      inventoryRow({ id: "row-b", contentHash: HASH_B, computeTargetId: "t2" }),
      inventoryRow({ id: "row-a", contentHash: HASH_A }),
    ]);
    foldOrphanUsageIntoMerged(forward, [
      orphanUsage({ invocationCount: 3, componentVersionHash: null }),
    ]);
    foldOrphanUsageIntoMerged(reverse, [
      orphanUsage({ invocationCount: 3, componentVersionHash: null }),
    ]);

    expect(forward.get(SLUG)?.totalInvocations).toBe(3);
    expect(reverse.get(SLUG)?.totalInvocations).toBe(3);
    expect(
      forward.get(fingerprintIdentityKey(SLUG, HASH_A))?.totalInvocations
    ).toBe(0);
    expect(
      reverse.get(fingerprintIdentityKey(SLUG, HASH_A))?.totalInvocations
    ).toBe(0);
  });

  it("synthesizes a versioned usage-only entry when no inventory bucket exists for the carried hash", () => {
    const merged = mergeComponentRows([]);
    foldOrphanUsageIntoMerged(merged, [
      orphanUsage({
        agentSessionId: "s1",
        invocationCount: 2,
        componentVersionHash: HASH_A,
      }),
      orphanUsage({
        agentSessionId: "s2",
        invocationCount: 4,
        componentVersionHash: HASH_A,
      }),
    ]);
    expect(merged.size).toBe(1);
    const entry = merged.get(fingerprintIdentityKey(SLUG, HASH_A));
    expect(entry?.versionFingerprint).toBe(HASH_A);
    expect(entry?.totalInvocations).toBe(6);
    expect(entry?.sessionIds.size).toBe(2);
  });

  it("splits orphan usage of the same name across the versions it actually ran against", () => {
    const merged = mergeComponentRows([]);
    foldOrphanUsageIntoMerged(merged, [
      orphanUsage({
        agentSessionId: "s1",
        invocationCount: 2,
        componentVersionHash: HASH_A,
      }),
      orphanUsage({
        agentSessionId: "s2",
        invocationCount: 4,
        componentVersionHash: HASH_B,
      }),
    ]);
    expect(merged.size).toBe(2);
    expect(
      merged.get(fingerprintIdentityKey(SLUG, HASH_A))?.totalInvocations
    ).toBe(2);
    expect(
      merged.get(fingerprintIdentityKey(SLUG, HASH_B))?.totalInvocations
    ).toBe(4);
  });
});

describe("version-identity keys-covered guard", () => {
  it("names every UsageGroupRow + OrphanUsageRow field so a new version field is a compile error, not a silent drop", () => {
    const usageGroupKeys: Record<keyof UsageGroupRow, true> = {
      agentComponentId: true,
      componentKind: true,
      componentKey: true,
      agentSessionId: true,
      gitBranch: true,
      harness: true,
      componentVersionHash: true,
      definitionHash: true,
      _sum: true,
      _max: true,
    };
    const orphanKeys: Record<keyof OrphanUsageRow, true> = {
      agentSessionId: true,
      componentKind: true,
      componentKey: true,
      harness: true,
      invocationCount: true,
      errorCount: true,
      firstInvokedAt: true,
      lastInvokedAt: true,
      componentVersionHash: true,
      definitionHash: true,
    };
    expect(usageGroupKeys.componentVersionHash).toBe(true);
    expect(usageGroupKeys.definitionHash).toBe(true);
    expect(orphanKeys.componentVersionHash).toBe(true);
    expect(orphanKeys.definitionHash).toBe(true);
  });
});

describe("displaySource", () => {
  it("prefers sourceUrl, else the identity key (unchanged pre-FEA-3982 behavior)", () => {
    const [withUrl] = [
      ...mergeComponentRows([
        inventoryRow({ sourceUrl: "github.com/acme/repo" }),
      ]).values(),
    ];
    expect(displaySource(withUrl)).toBe("github.com/acme/repo");

    const [withoutUrl] = [
      ...mergeComponentRows([inventoryRow({ sourceUrl: null })]).values(),
    ];
    expect(displaySource(withoutUrl)).toBe("code-review");
  });
});

describe("resolveDetailSourceType", () => {
  const baseRow = {
    componentKind: AgentComponentKind.Skill,
    packId: null as string | null,
    scope: null as string | null,
    projectPath: null as string | null,
  };

  it("resolves Pack when the row carries a pack id — the installable case", () => {
    expect(resolveDetailSourceType({ ...baseRow, packId: "acme-pack" })).toBe(
      SourceType.Pack
    );
  });

  it("resolves Server for MCP tools regardless of pack id", () => {
    expect(
      resolveDetailSourceType({
        ...baseRow,
        componentKind: AgentComponentKind.Mcp,
        packId: "acme-pack",
      })
    ).toBe(SourceType.Server);
  });

  it("resolves Repo for a project-scoped / project-path row", () => {
    expect(resolveDetailSourceType({ ...baseRow, scope: "project" })).toBe(
      SourceType.Repo
    );
    expect(
      resolveDetailSourceType({ ...baseRow, projectPath: "/repo/.claude" })
    ).toBe(SourceType.Repo);
  });

  it("falls back to Local when no pack/repo provenance resolves", () => {
    expect(resolveDetailSourceType(baseRow)).toBe(SourceType.Local);
  });
});

describe("resolveMergedSourceType", () => {
  it("resolves Pack when any folded inventory version carried a pack id", () => {
    const [entry] = [
      ...mergeComponentRows([inventoryRow({ packId: "acme-pack" })]).values(),
    ];
    expect(resolveMergedSourceType(entry)).toBe(SourceType.Pack);
  });

  it("resolves Server for MCP-kind merged rows", () => {
    const [entry] = [
      ...mergeComponentRows([
        inventoryRow({ componentKind: AgentComponentKind.Mcp }),
      ]).values(),
    ];
    expect(resolveMergedSourceType(entry)).toBe(SourceType.Server);
  });

  it("keeps the pre-fix Repo default for a pack-less list row (no scope data folded)", () => {
    const [entry] = [
      ...mergeComponentRows([inventoryRow({ packId: null })]).values(),
    ];
    expect(resolveMergedSourceType(entry)).toBe(SourceType.Repo);
  });
});

describe("resolveDetailSourceProjection", () => {
  const baseRow = {
    componentKind: AgentComponentKind.Skill,
    packId: null as string | null,
    scope: null as string | null,
    projectPath: null as string | null,
    sourceUrl: null as string | null,
  };

  it("returns Pack + the pack id (not the repo URL) for a pack-sourced row", () => {
    const { sourceType, source } = resolveDetailSourceProjection(
      [{ ...baseRow, packId: "acme-pack", sourceUrl: "github.com/acme/repo" }],
      "code-review"
    );
    expect(sourceType).toBe(SourceType.Pack);
    expect(source).toBe("acme-pack");
  });

  it("unions the pack id across version rows (canonical row lost provenance)", () => {
    const { sourceType, source } = resolveDetailSourceProjection(
      [
        { ...baseRow, packId: null, sourceUrl: "github.com/acme/repo" },
        { ...baseRow, packId: "acme-pack" },
      ],
      "code-review"
    );
    expect(sourceType).toBe(SourceType.Pack);
    expect(source).toBe("acme-pack");
  });

  it("keeps Repo + sourceUrl for a project-scoped (pack-less) row", () => {
    const { sourceType, source } = resolveDetailSourceProjection(
      [{ ...baseRow, scope: "project", sourceUrl: "github.com/acme/repo" }],
      "code-review"
    );
    expect(sourceType).toBe(SourceType.Repo);
    expect(source).toBe("github.com/acme/repo");
  });

  it("falls back to the component key when a non-pack row has no sourceUrl", () => {
    const { source } = resolveDetailSourceProjection(
      [{ ...baseRow, scope: "project" }],
      "code-review"
    );
    expect(source).toBe("code-review");
  });
});

describe("resolveMergedSource", () => {
  it("returns the folded pack id (not the repo URL) for a Pack list row", () => {
    const [entry] = [
      ...mergeComponentRows([
        inventoryRow({
          packId: "acme-pack",
          sourceUrl: "github.com/acme/repo",
        }),
      ]).values(),
    ];
    expect(resolveMergedSource(entry)).toBe("acme-pack");
  });

  it("keeps the displaySource value (sourceUrl/key) for a pack-less list row", () => {
    const [entry] = [
      ...mergeComponentRows([
        inventoryRow({ packId: null, sourceUrl: "github.com/acme/repo" }),
      ]).values(),
    ];
    expect(resolveMergedSource(entry)).toBe("github.com/acme/repo");
  });
});

describe("resolveOrphanSourceType", () => {
  it("resolves Server for an orphan MCP tool (list/detail taxonomy parity)", () => {
    expect(resolveOrphanSourceType(AgentComponentKind.Mcp)).toBe(
      SourceType.Server
    );
  });

  it("keeps the Repo default for a non-MCP orphan (no inventory provenance)", () => {
    expect(resolveOrphanSourceType(AgentComponentKind.Skill)).toBe(
      SourceType.Repo
    );
  });
});
