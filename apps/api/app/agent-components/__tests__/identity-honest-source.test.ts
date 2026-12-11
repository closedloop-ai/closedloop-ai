import {
  AgentComponentKind,
  SourceType,
} from "@repo/api/src/types/agent-component";
import { ComponentScope } from "@repo/api/src/types/component-scope";
import { describe, expect, it } from "vitest";
import {
  foldOrphanUsageIntoMerged,
  type InventoryRow,
  type MergedComponent,
  mergeComponentRows,
  resolveDetailHonestSource,
  resolveMergedHonestSource,
  resolveMergedSource,
} from "../identity";
import { inventoryRow, orphanUsage } from "./identity-test-fixtures";

describe("resolveMergedHonestSource", () => {
  function mergedEntryFor(overrides: Partial<InventoryRow>): MergedComponent {
    const [entry] = [...mergeComponentRows([inventoryRow(overrides)]).values()];
    return entry;
  }

  function honestSourceFor(overrides: Partial<InventoryRow>) {
    return resolveMergedHonestSource(mergedEntryFor(overrides));
  }

  const NO_PROVENANCE = {
    hasProvenance: false,
    source: null,
    sourceType: SourceType.Local,
  };
  const BARE = {
    packId: null,
    sourceUrl: null,
    scope: null,
    projectPath: null,
    installPath: null,
  } satisfies Partial<InventoryRow>;

  it("reports NO provenance for a row that carries none — the echo case", () => {
    expect(resolveMergedSource(mergedEntryFor(BARE))).toBe("code-review");
    expect(honestSourceFor(BARE)).toEqual(NO_PROVENANCE);
  });

  it("treats a plugin whose pack id IS its own identity key as no provenance", () => {
    expect(
      honestSourceFor({
        ...BARE,
        componentKind: AgentComponentKind.Plugin,
        componentKey: "code",
        name: "code",
        packId: "code",
      })
    ).toEqual(NO_PROVENANCE);
  });

  it("normalizes BOTH operands, so a MIXED-CASE plugin pack id is still the echo", () => {
    const mixedCase = {
      ...BARE,
      componentKind: AgentComponentKind.Plugin,
      componentKey: "ClosedLoop",
      name: "ClosedLoop",
      packId: "ClosedLoop",
    };
    expect(mergedEntryFor(mixedCase).key).toBe("closedloop");
    expect(honestSourceFor(mixedCase)).toEqual(NO_PROVENANCE);
  });

  it("does NOT treat an install path as provenance", () => {
    expect(
      honestSourceFor({
        ...BARE,
        installPath: "/home/someone/.claude/skills/code-review/SKILL.md",
      })
    ).toEqual(NO_PROVENANCE);
  });

  it("resolves Pack + the pack id for a REAL pack, MCP kind included", () => {
    const fromPack = {
      hasProvenance: true,
      source: "acme-pack",
      sourceType: SourceType.Pack,
    };
    expect(honestSourceFor({ packId: "acme-pack" })).toEqual(fromPack);
    expect(
      honestSourceFor({
        componentKind: AgentComponentKind.Mcp,
        packId: "acme-pack",
      })
    ).toEqual(fromPack);
  });

  it("resolves Server for an MCP tool with no provenance at all", () => {
    expect(
      honestSourceFor({ ...BARE, componentKind: AgentComponentKind.Mcp })
    ).toEqual({
      hasProvenance: false,
      source: null,
      sourceType: SourceType.Server,
    });
  });

  it("resolves Repo + the sourceUrl — for MCP too, and ahead of any scope", () => {
    const fromRepo = {
      hasProvenance: true,
      source: "github.com/acme/repo",
      sourceType: SourceType.Repo,
    };
    expect(
      honestSourceFor({
        componentKind: AgentComponentKind.Mcp,
        sourceUrl: "github.com/acme/repo",
      })
    ).toEqual(fromRepo);
    expect(
      honestSourceFor({ sourceUrl: "github.com/acme/repo", scope: "user" })
    ).toEqual(fromRepo);
  });

  it("resolves Repo for a project-scoped row", () => {
    expect(honestSourceFor({ scope: "project" })).toEqual({
      hasProvenance: true,
      source: "project",
      sourceType: SourceType.Repo,
    });
  });

  it("never emits projectPath itself as the source value", () => {
    const projectPath = "/home/someone/Workspace/private-client-repo";

    expect(honestSourceFor({ projectPath })).toEqual({
      hasProvenance: true,
      source: ComponentScope.Project,
      sourceType: SourceType.Repo,
    });
    expect(honestSourceFor({ projectPath, scope: "user" })).toEqual({
      hasProvenance: true,
      source: "user",
      sourceType: SourceType.Local,
    });
  });

  it("resolves Local + the scope for a user-scoped row", () => {
    expect(resolveMergedSource(mergedEntryFor({ scope: "user" }))).toBe(
      "code-review"
    );
    expect(honestSourceFor({ scope: "user" })).toEqual({
      hasProvenance: true,
      source: "user",
      sourceType: SourceType.Local,
    });
  });

  it("carries no provenance for a synthetic usage-only bucket (no inventory row)", () => {
    const mergedMap = mergeComponentRows([]);
    foldOrphanUsageIntoMerged(mergedMap, [
      orphanUsage({ componentKind: AgentComponentKind.Mcp }),
    ]);
    const [entry] = [...mergedMap.values()];

    expect(resolveMergedHonestSource(entry)).toEqual({
      hasProvenance: false,
      source: null,
      sourceType: SourceType.Server,
    });
  });
});

describe("resolveDetailHonestSource", () => {
  const canonicalRow = {
    componentKind: AgentComponentKind.Skill,
    packId: null as string | null,
    scope: "user" as string | null,
    projectPath: null as string | null,
    sourceUrl: null as string | null,
  };
  const supersededPackRow = {
    ...canonicalRow,
    packId: "legacy-pack",
    scope: null,
  };

  it("reads the canonical row's pack, not a pack unioned from a superseded version", () => {
    expect(
      resolveDetailHonestSource(
        [canonicalRow, supersededPackRow],
        "code-review"
      )
    ).toEqual({
      hasProvenance: true,
      source: "user",
      sourceType: SourceType.Local,
    });
  });

  it("agrees with the list projection for the same representative row", () => {
    const listAnswer = resolveMergedHonestSource(
      mergedEntryForRows([inventoryRow({ id: "row-new", scope: "user" })])
    );
    const detailAnswer = resolveDetailHonestSource(
      [canonicalRow, supersededPackRow],
      "code-review"
    );

    expect(detailAnswer).toEqual(listAnswer);
  });

  it("still reports the canonical row's OWN pack as provenance", () => {
    expect(
      resolveDetailHonestSource(
        [{ ...canonicalRow, packId: "code", scope: null }],
        "code-review"
      )
    ).toEqual({
      hasProvenance: true,
      source: "code",
      sourceType: SourceType.Pack,
    });
  });
});

function mergedEntryForRows(rows: InventoryRow[]): MergedComponent {
  const [entry] = [...mergeComponentRows(rows).values()];
  return entry;
}
