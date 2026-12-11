import {
  type AgentComponentHonestSource,
  AgentComponentKind,
  SourceType,
} from "@repo/api/src/types/agent-component";
import { ComponentScope } from "@repo/api/src/types/component-scope";
import {
  type ComponentSourceProvenance,
  stripUrlUserinfo,
} from "@repo/api/src/types/component-source";

export type HonestSourceRow = {
  component_kind: string;
  external_id: string;
  component_key: string | null;
  source: string | null;
  /**
   * ISS-5009: the repository/remote recorded for a plugin row. Its writers are
   * `component-scanner.ts`'s two plugin-row upserts: `upsertPluginComponent`,
   * which copies the pack's `source_url`, and `upsertInstalledPluginComponent`,
   * which records the marketplace's registry source (ISS-14299). This — not
   * `source` — is the desktop twin of the cloud's `sourceUrl`.
   */
  source_url: string | null;
  install_path: string | null;
  pack_id: string | null;
  scope: string | null;
  project_path: string | null;
};

export function toSourceType(row: HonestSourceRow): SourceType {
  if (row.component_kind === AgentComponentKind.Mcp) {
    return SourceType.Server;
  }
  if (row.pack_id) {
    return SourceType.Pack;
  }
  if (row.project_path || row.scope === ComponentScope.Project) {
    return SourceType.Repo;
  }
  return SourceType.Local;
}

export function displaySource(row: HonestSourceRow): string {
  if (row.pack_id) {
    return row.pack_id;
  }
  if (row.source) {
    return row.source;
  }
  if (row.scope) {
    return row.scope;
  }
  return row.install_path ?? row.external_id;
}

export function honestSourceOf(
  row: HonestSourceRow,
  kind: AgentComponentKind
): AgentComponentHonestSource {
  if (row.pack_id && !isIdentityEcho(row, row.pack_id)) {
    return {
      hasProvenance: true,
      source: row.pack_id,
      sourceType: SourceType.Pack,
    };
  }
  // answers `{true, sourceUrl, Repo}` for the SAME component — precisely the
  const repoProvenance = row.source_url ?? row.source;
  if (repoProvenance) {
    return {
      hasProvenance: true,
      source: stripUrlUserinfo(repoProvenance),
      sourceType: SourceType.Repo,
    };
  }
  if (row.scope && row.scope !== ComponentScope.Project) {
    return {
      hasProvenance: true,
      source: row.scope,
      sourceType: SourceType.Local,
    };
  }
  if (row.project_path || row.scope === ComponentScope.Project) {
    return {
      hasProvenance: true,
      source: row.scope ?? ComponentScope.Project,
      sourceType: SourceType.Repo,
    };
  }
  return noProvenanceHonestSource(kind);
}

export function noProvenanceHonestSource(
  kind: AgentComponentKind
): AgentComponentHonestSource {
  return {
    hasProvenance: false,
    source: null,
    sourceType:
      kind === AgentComponentKind.Mcp ? SourceType.Server : SourceType.Local,
  };
}

function normalizeSourceCandidate(value: string | null): string {
  return (value ?? "").toLowerCase().trim();
}

function isIdentityEcho(row: HonestSourceRow, value: string): boolean {
  const normalized = normalizeSourceCandidate(value);
  return (
    normalized === normalizeSourceCandidate(row.component_key) ||
    normalized === normalizeSourceCandidate(row.external_id)
  );
}

export function sourceProvenanceOf(
  row: HonestSourceRow
): ComponentSourceProvenance {
  return {
    packId: row.pack_id,
    sourceUrl: row.source_url,
    scope: row.scope,
    projectPath: row.project_path,
    installPath: row.install_path,
    identityKeys: [row.component_key, row.external_id],
  };
}
