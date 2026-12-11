import { createHash } from "node:crypto";
import {
  closeSync,
  existsSync,
  constants as fsConstants,
  fstatSync,
  openSync,
  readSync,
} from "node:fs";
import path from "node:path";
import {
  AgentComponentKind,
  Harness,
} from "@repo/api/src/types/agent-component";
import { isTccProtectedPath } from "../../shared/sandbox-policy.js";
import { gatewayLog } from "../logging/gateway-logger.js";
import { getCodexConfigPath } from "../util/codex-home-paths.js";
import { resolveClaudeHome } from "./claude-home.js";
import { applyComponentTombstone } from "./component-tombstone.js";
import {
  ComponentScope,
  type ComponentScope as ComponentScopeType,
} from "./definition-content-collector.js";
import { getRecentProjectRoots, type PackScannerDb } from "./pack-scanner.js";

const MCP_SERVERS_HEADER_RE =
  /^\s*\[\s*mcp_servers\s*\.\s*(?:"([^"]+)"|'([^']+)'|([^.\]\s]+))\s*\]\s*$/;
const LINE_SPLIT_RE = /\r?\n/;

const MAX_MCP_CONFIG_BYTES = 4 * 1024 * 1024;

type DiscoveredMcpServer = {
  name: string;
  scope: ComponentScopeType | null;
  harness: Harness;
  projectPath: string | null;
};

export type McpDiscoverySummary = {
  discovered: number;
  upserted: number;
  skipped: number;
  tombstoned: number;
};

function deterministicComponentId(kind: string, externalId: string): string {
  return createHash("sha256")
    .update(`${kind}|${externalId}`)
    .digest("hex")
    .slice(0, 32);
}

function safeReadMcpConfig(p: string): string | null {
  if (isTccProtectedPath(p)) {
    return null;
  }
  let fd: number | null = null;
  try {
    // biome-ignore lint/suspicious/noBitwiseOperators: file open flags require bitwise OR
    const flags = fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW;
    fd = openSync(p, flags);
    const stat = fstatSync(fd);
    if (!stat.isFile()) {
      return null;
    }
    const size = Math.min(stat.size, MAX_MCP_CONFIG_BYTES);
    if (size === 0) {
      return "";
    }
    const buffer = Buffer.allocUnsafe(size);
    let offset = 0;
    while (offset < size) {
      const bytesRead = readSync(fd, buffer, offset, size - offset, offset);
      if (bytesRead <= 0) {
        break;
      }
      offset += bytesRead;
    }
    return buffer.toString("utf8", 0, offset);
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {}
    }
  }
}

function isPersistableServerName(name: string): boolean {
  return name.trim().length > 0;
}

function serverNamesFromJson(parsed: unknown): string[] {
  if (parsed === null || typeof parsed !== "object") {
    return [];
  }
  const servers = (parsed as Record<string, unknown>).mcpServers;
  if (
    servers === null ||
    typeof servers !== "object" ||
    Array.isArray(servers)
  ) {
    return [];
  }
  return Object.keys(servers as Record<string, unknown>).filter(
    isPersistableServerName
  );
}

function serverNamesFromCodexToml(content: string): string[] {
  const names: string[] = [];
  for (const rawLine of content.split(LINE_SPLIT_RE)) {
    const match = MCP_SERVERS_HEADER_RE.exec(rawLine);
    if (!match) {
      continue;
    }
    const name = (match[1] ?? match[2] ?? match[3] ?? "").trim();
    if (isPersistableServerName(name)) {
      names.push(name);
    }
  }
  return names;
}

function foldServer(
  byName: Map<string, DiscoveredMcpServer>,
  next: DiscoveredMcpServer
): void {
  const existing = byName.get(next.name);
  if (!existing) {
    byName.set(next.name, next);
    return;
  }
  if (existing.harness !== next.harness) {
    existing.harness = Harness.Both;
  }
}

function discoverFromJsonConfig(
  byName: Map<string, DiscoveredMcpServer>,
  config: McpDiscoveryClaudeConfig
): void {
  const raw = safeReadMcpConfig(config.path);
  if (raw === null) {
    return;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return;
  }
  for (const name of serverNamesFromJson(parsed)) {
    foldServer(byName, {
      name,
      scope: config.scope,
      harness: Harness.Claude,
      projectPath: config.projectPath ?? null,
    });
  }
}

function discoverFromCodexConfig(
  byName: Map<string, DiscoveredMcpServer>
): void {
  const configPath = getCodexConfigPath();
  const raw = safeReadMcpConfig(configPath);
  if (raw === null) {
    return;
  }
  for (const name of serverNamesFromCodexToml(raw)) {
    foldServer(byName, {
      name,
      scope: ComponentScope.User,
      harness: Harness.Codex,
      projectPath: null,
    });
  }
}

const HARNESS_FOLD_SQL = `CASE
             WHEN agent_components.harness IS NULL THEN excluded.harness
             WHEN excluded.harness IS NULL THEN agent_components.harness
             WHEN agent_components.harness = excluded.harness THEN agent_components.harness
             ELSE '${Harness.Both}'
           END`;

async function upsertMcpComponent(
  db: PackScannerDb,
  server: DiscoveredMcpServer,
  now: string,
  summary: McpDiscoverySummary
): Promise<void> {
  const id = deterministicComponentId(AgentComponentKind.Mcp, server.name);
  const scope = server.scope;
  try {
    await db.write((client) =>
      client.$executeRawUnsafe(
        `INSERT INTO agent_components
           (id, component_kind, external_id, component_key, name,
            scope, harness, resolved_state,
            local_project_path, first_seen_at, last_seen_at)
         VALUES ($1, $2, $3, $3, $3, $4, $5, 'unresolved', $7, $6, $6)
         ON CONFLICT (component_kind, external_id) DO UPDATE SET
           scope        = COALESCE(agent_components.scope, excluded.scope),
           local_project_path = COALESCE(excluded.local_project_path,
                                         agent_components.local_project_path),
           harness      = ${HARNESS_FOLD_SQL},
           last_seen_at = excluded.last_seen_at,
           uninstalled_at = NULL`,
        id,
        AgentComponentKind.Mcp,
        server.name,
        scope,
        server.harness,
        now,
        server.projectPath
      )
    );
    summary.upserted += 1;
  } catch (e: unknown) {
    summary.skipped += 1;
    const msg = e instanceof Error ? e.message : String(e);
    gatewayLog.warn(
      "mcp-discovery",
      `failed to upsert mcp server "${server.name}": ${msg}`
    );
  }
}

export type McpDiscoveryClaudeConfig = {
  path: string;
  scope: ComponentScopeType | null;
  projectPath?: string;
};

export type McpDiscoveryRoots = {
  claudeJsonConfigs?: readonly McpDiscoveryClaudeConfig[];
  includeCodex?: boolean;
  heldProjectPaths?: readonly string[];
  holdUserScoped?: boolean;
};

async function tombstoneAbsentMcpComponents(
  db: PackScannerDb,
  scanStartedAt: string,
  summary: McpDiscoverySummary,
  roots: McpDiscoveryRoots
): Promise<void> {
  const whereParams: string[] = [AgentComponentKind.Mcp];
  const param = (value: string): string => {
    whereParams.push(value);
    return `$${whereParams.length + 2}`;
  };
  let whereSql = `component_kind = $3
            AND name = external_id
            AND uninstalled_at IS NULL
            AND (last_seen_at IS NULL OR last_seen_at < $1)`;
  if (roots.holdUserScoped) {
    whereSql += ` AND (scope IS NULL OR scope <> ${param(ComponentScope.User)})`;
  }
  const heldProjectPaths = roots.heldProjectPaths ?? [];
  if (heldProjectPaths.length > 0) {
    whereSql += ` AND (scope IS NULL OR scope <> ${param(ComponentScope.Project)}
            OR (local_project_path IS NOT NULL
                AND local_project_path NOT IN (${heldProjectPaths.map(param).join(", ")})))`;
  }
  try {
    summary.tombstoned = await applyComponentTombstone(db, {
      uninstalledAt: scanStartedAt,
      scanInstant: scanStartedAt,
      whereSql,
      whereParams,
    });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    gatewayLog.warn(
      "mcp-discovery",
      `tombstone absent mcp servers failed: ${msg}`
    );
  }
}

export async function discoverMcpServers(
  db: PackScannerDb,
  roots: McpDiscoveryRoots,
  nowIso: string = new Date().toISOString()
): Promise<McpDiscoverySummary> {
  const summary: McpDiscoverySummary = {
    discovered: 0,
    upserted: 0,
    skipped: 0,
    tombstoned: 0,
  };
  const byName = new Map<string, DiscoveredMcpServer>();

  for (const config of roots.claudeJsonConfigs ?? []) {
    discoverFromJsonConfig(byName, config);
  }
  if (roots.includeCodex) {
    discoverFromCodexConfig(byName);
  }

  summary.discovered = byName.size;
  for (const server of byName.values()) {
    await upsertMcpComponent(db, server, nowIso, summary);
  }
  await tombstoneAbsentMcpComponents(db, nowIso, summary, roots);
  return summary;
}

export async function discoverMcpServersFromDefaults(
  db: PackScannerDb
): Promise<McpDiscoverySummary> {
  let projectRoots: string[] = [];
  let heldProjectPaths: string[] = [];
  try {
    const recentRoots = await getRecentProjectRoots(db);
    const protectedRoots = recentRoots.filter((root) =>
      isTccProtectedPath(root)
    );
    projectRoots = recentRoots.filter((root) => !protectedRoots.includes(root));
    heldProjectPaths = protectedRoots.filter((root) =>
      existsSync(path.join(root, ".mcp.json"))
    );
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    gatewayLog.warn("mcp-discovery", `failed to resolve project roots: ${msg}`);
  }

  const claudeHome = resolveClaudeHome();
  const homeDir = path.dirname(claudeHome);
  const userConfigPath = path.join(homeDir, ".claude.json");
  const holdUserScoped = [userConfigPath, getCodexConfigPath()].some(
    (configPath) => isTccProtectedPath(configPath) && existsSync(configPath)
  );
  const claudeJsonConfigs: McpDiscoveryClaudeConfig[] = [
    {
      path: userConfigPath,
      scope: ComponentScope.User,
    },
    ...projectRoots.map((root) => ({
      path: path.join(root, ".mcp.json"),
      scope: ComponentScope.Project,
      projectPath: root,
    })),
  ];

  return discoverMcpServers(db, {
    claudeJsonConfigs,
    includeCodex: true,
    heldProjectPaths,
    holdUserScoped,
  });
}
