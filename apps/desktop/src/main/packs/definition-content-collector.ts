import { createHash } from "node:crypto";
import { accessSync, constants as fsConstants } from "node:fs";
import os from "node:os";
import path from "node:path";
import { computeDefinitionHash } from "@repo/api/src/definition-fingerprint";
import {
  type HarnessImportMode,
  HarnessImportMode as HarnessImportModeValue,
  type NormalizedDefinitionKind,
  type NormalizedInvocationDefinitionEvidence,
  type NormalizedSession,
} from "@repo/lib/harness/types";
import {
  commandUserTurnId,
  normalizeCommandComponentKey,
} from "@repo/lib/sessions/command-user-turn-id";
import { isTccProtectedPath } from "../../shared/sandbox-policy.js";
import { drainOwedRevisionRebinds } from "../database/component-revision-rebind-owed.js";
import { gatewayLog } from "../logging/gateway-logger.js";
import { resolveClaudeHome, resolveCodexHome } from "./claude-home.js";
import {
  type DefinitionApplyContext,
  type DefinitionCollectorRoots,
  deriveDefinitionApplyContext,
  discoverDefinitions,
  normalizeScanRoot,
  readContainedDefinition,
  resolveDefaultDefinitionScanRoots,
} from "./definition-discovery.js";
import {
  type DefinitionVariants,
  type DiscoveredDefinition,
  sha256Hex,
  upsertDefinitionVersion,
} from "./definition-variant-fold.js";
import { getRecentProjectRoots, type PackScannerDb } from "./pack-scanner.js";
import { parseSkillFrontmatter } from "./skill-files.js";

export type DefinitionCollectorSummary = {
  upserted: number;
  skipped: number;
};

type FocusedInvocation = {
  invocationId: string;
  kind: NormalizedDefinitionKind;
  rawName: string;
  normalizedName: string;
  invokedAt: string;
};

export type InvocationDefinitionCaptureOptions = {
  importMode: HarnessImportMode;
  roots?: DefinitionCollectorRoots;
  now?: () => Date;
};

const LEADING_SLASH = /^\//;

function deterministicComponentId(kind: string, externalId: string): string {
  return createHash("sha256")
    .update(`${kind}|${externalId}`)
    .digest("hex")
    .slice(0, 32);
}

export const ComponentScope = {
  User: "user",
  Project: "project",
  Plugin: "plugin",
} as const;
export type ComponentScope =
  (typeof ComponentScope)[keyof typeof ComponentScope];

const CLAUDE_PLUGINS_SEGMENT = `${path.sep}.claude${path.sep}plugins${path.sep}`;
const CLAUDE_DIR_SEGMENT = `${path.sep}.claude${path.sep}`;

function isUnder(child: string, parent: string): boolean {
  if (!parent) {
    return false;
  }
  const withSep = parent.endsWith(path.sep) ? parent : parent + path.sep;
  return child === parent || child.startsWith(withSep);
}

export function deriveComponentScope(
  installPath: string | null | undefined,
  projectPath: string | null | undefined,
  homeDir: string | null | undefined,
  userScopeRoots: readonly string[] = []
): ComponentScope | null {
  if (!installPath) {
    return null;
  }
  const p = path.normalize(installPath);

  if (p.includes(CLAUDE_PLUGINS_SEGMENT)) {
    return ComponentScope.Plugin;
  }

  if (projectPath && isUnder(p, path.normalize(projectPath))) {
    return ComponentScope.Project;
  }

  if (homeDir) {
    const claudeHome = path.join(path.normalize(homeDir), ".claude");
    if (isUnder(p, claudeHome)) {
      return ComponentScope.User;
    }
  }
  for (const root of userScopeRoots) {
    if (root && isUnder(p, path.normalize(root))) {
      return ComponentScope.User;
    }
  }

  if (p.includes(CLAUDE_DIR_SEGMENT)) {
    return ComponentScope.Project;
  }

  return null;
}

export function captureInvocationDefinitionEvidence(
  session: NormalizedSession,
  options: InvocationDefinitionCaptureOptions
): NormalizedInvocationDefinitionEvidence[] {
  if (options.importMode !== HarnessImportModeValue.LiveWatcher) {
    return [];
  }
  const invocations = focusedInvocations(session);
  if (invocations.length === 0) {
    return [];
  }
  const roots = options.roots ?? defaultFocusedRoots(session.cwd);
  const now = options.now ?? (() => new Date());
  const evidenceByInvocationId = new Map<
    string,
    NormalizedInvocationDefinitionEvidence
  >();
  const invocationGroups = new Map<string, FocusedInvocation[]>();
  for (const invocation of invocations) {
    const key = `${invocation.kind}\0${invocation.normalizedName}`;
    const group = invocationGroups.get(key);
    if (group) {
      group.push(invocation);
    } else {
      invocationGroups.set(key, [invocation]);
    }
  }
  for (const group of invocationGroups.values()) {
    const latest = group.reduce((current, invocation) =>
      invocation.invokedAt > current.invokedAt ? invocation : current
    );
    const matching = stableDefinitionSnapshots(latest, roots, now);
    if (matching.length === 0) {
      continue;
    }
    if (matching.length !== 1) {
      continue;
    }
    const snapshot = matching[0];
    const sourceModifiedAtMs = Date.parse(snapshot.sourceModifiedAt);
    const capturedAtMs = Date.parse(snapshot.capturedAt);
    for (const invocation of group) {
      const invokedAtMs = Date.parse(invocation.invokedAt);
      if (sourceModifiedAtMs <= invokedAtMs && invokedAtMs <= capturedAtMs) {
        evidenceByInvocationId.set(invocation.invocationId, {
          ...snapshot,
          ...invocation,
        });
      }
    }
  }
  return invocations.flatMap((invocation) => {
    const evidence = evidenceByInvocationId.get(invocation.invocationId);
    return evidence ? [evidence] : [];
  });
}

function focusedInvocations(session: NormalizedSession): FocusedInvocation[] {
  const invocations: FocusedInvocation[] = [];
  for (const [index, skill] of session.skills.entries()) {
    if (!skill.timestamp) {
      continue;
    }
    invocations.push({
      invocationId:
        skill.providerToolUseId ??
        `skill:${index}:${skill.timestamp}:${skill.name}`,
      kind: "skill",
      rawName: skill.rawName ?? skill.name,
      normalizedName: skill.normalizedName ?? skill.name,
      invokedAt: skill.timestamp,
    });
  }
  for (const [index, command] of session.slashCommands.entries()) {
    const normalizedName = normalizeCommandComponentKey(
      command.normalizedName ?? command.name
    );
    invocations.push({
      invocationId: commandUserTurnId(command, index),
      kind: "command",
      rawName: command.rawName ?? command.name,
      normalizedName,
      invokedAt: command.timestamp,
    });
  }
  return invocations;
}

function defaultFocusedRoots(cwd: string | null): DefinitionCollectorRoots {
  const projectCwd = cwd && !isTccProtectedPath(cwd) ? cwd : null;
  const projectSkillRoots = projectCwd
    ? [
        path.join(projectCwd, ".claude", "skills"),
        path.join(projectCwd, ".agents", "skills"),
        path.join(projectCwd, ".codex", "skills"),
      ]
    : [];
  const projectClaudeRoots = projectCwd
    ? [path.join(projectCwd, ".claude")]
    : [];
  return {
    skillRoots: [
      ...projectSkillRoots,
      path.join(resolveClaudeHome(), "skills"),
      path.join(resolveCodexHome(), "skills"),
      path.join(os.homedir(), ".agents", "skills"),
    ],
    claudeRoots: [...projectClaudeRoots, resolveClaudeHome()],
  };
}

function stableDefinitionSnapshots(
  invocation: FocusedInvocation,
  roots: DefinitionCollectorRoots,
  now: () => Date
): NormalizedInvocationDefinitionEvidence[] {
  const snapshots: NormalizedInvocationDefinitionEvidence[] = [];
  for (const candidate of definitionCandidatePaths(invocation, roots)) {
    const snapshot = stableDefinitionSnapshot(invocation, candidate, now);
    if (snapshot) {
      snapshots.push(snapshot);
    }
  }
  return snapshots;
}

type DefinitionCandidate = { candidatePath: string; rootDir: string };

function definitionCandidatePaths(
  invocation: FocusedInvocation,
  roots: DefinitionCollectorRoots
): DefinitionCandidate[] {
  const relativeName = invocation.normalizedName.replace(LEADING_SLASH, "");
  const candidates = new Map<string, DefinitionCandidate>();
  const add = (candidatePath: string, rootDir: string) => {
    if (!candidates.has(candidatePath)) {
      candidates.set(candidatePath, { candidatePath, rootDir });
    }
  };
  if (invocation.kind === "skill") {
    for (const rawRoot of roots.skillRoots ?? []) {
      const { dir } = normalizeScanRoot(rawRoot);
      add(path.join(dir, relativeName, "SKILL.md"), dir);
      if (path.basename(dir) === relativeName) {
        add(path.join(dir, "SKILL.md"), dir);
      }
    }
  } else {
    const subdir = invocation.kind === "command" ? "commands" : "agents";
    for (const rawRoot of roots.claudeRoots ?? []) {
      const { dir } = normalizeScanRoot(rawRoot);
      add(path.join(dir, subdir, `${relativeName}.md`), dir);
    }
  }
  return [...candidates.values()];
}

function stableDefinitionSnapshot(
  invocation: FocusedInvocation,
  candidate: DefinitionCandidate,
  now: () => Date
): NormalizedInvocationDefinitionEvidence | null {
  const invokedAtMs = Date.parse(invocation.invokedAt);
  if (!Number.isFinite(invokedAtMs)) {
    return null;
  }
  const { candidatePath, rootDir } = candidate;
  try {
    const read = readContainedDefinition(candidatePath, rootDir);
    if (!read) {
      return null;
    }
    const { content, stat: after } = read;
    const normalizedName = definitionNameFromContent(
      invocation.kind,
      candidatePath,
      content
    );
    if (normalizedName !== invocation.normalizedName) {
      return null;
    }
    const capturedAt = now().toISOString();
    const capturedAtMs = Date.parse(capturedAt);
    if (!(after.mtimeMs <= invokedAtMs && invokedAtMs <= capturedAtMs)) {
      return null;
    }
    const fingerprint = computeDefinitionHash({
      frontmatter: "",
      body: content,
      kind: invocation.kind,
    });
    return {
      ...invocation,
      content,
      ...fingerprint,
      definitionFormat: "md",
      sourcePath: candidatePath,
      sourceModifiedAt: new Date(after.mtimeMs).toISOString(),
      capturedAt,
    };
  } catch {
    return null;
  }
}

function definitionNameFromContent(
  kind: NormalizedDefinitionKind,
  candidatePath: string,
  content: string
): string {
  const metadataName = parseSkillFrontmatter(content)?.name;
  if (kind === "skill") {
    return metadataName || path.basename(path.dirname(candidatePath));
  }
  const baseName = metadataName || path.basename(candidatePath, ".md");
  return kind === "command" ? normalizeCommandComponentKey(baseName) : baseName;
}

async function upsertDefinition(
  db: PackScannerDb,
  def: DiscoveredDefinition,
  now: string,
  homeDir: string,
  userScopeRoots: readonly string[] = []
): Promise<void> {
  const id = deterministicComponentId(def.kind, def.externalId);
  const hash = sha256Hex(def.content);
  const scope = deriveComponentScope(
    def.installPath,
    def.projectPath,
    homeDir,
    userScopeRoots
  );
  const projectPath = def.projectPath ?? null;
  const harness = def.harness;
  await db.write((client) =>
    client.$executeRawUnsafe(
      `INSERT INTO agent_components
         (id, component_kind, external_id, component_key, name, install_path,
          scope, project_path, harness, content, content_hash, resolved_state,
          first_seen_at, last_seen_at)
       VALUES ($1, $2, $3, $3, $4, $5, $6, $7, $8, $9, $10, 'resolved', $11, $11)
       ON CONFLICT (component_kind, external_id) DO UPDATE SET
         component_key  = excluded.component_key,
         name           = COALESCE(agent_components.name, excluded.name),
         install_path   = excluded.install_path,
         scope          = COALESCE(excluded.scope, agent_components.scope),
         project_path   = COALESCE(excluded.project_path, agent_components.project_path),
         harness        = COALESCE(excluded.harness, agent_components.harness),
         content        = excluded.content,
         content_hash   = excluded.content_hash,
         resolved_state = 'resolved',
         last_seen_at   = excluded.last_seen_at`,
      id,
      def.kind,
      def.externalId,
      def.name,
      def.installPath,
      scope,
      projectPath,
      harness,
      def.content,
      hash,
      now
    )
  );

  await upsertDefinitionVersion(db, def, hash, now);
}

export function classifyDefinitionAccess(
  installPath: string | null | undefined
): "accessible" | "inaccessible" | "missing" {
  if (!installPath) {
    return "inaccessible";
  }
  try {
    accessSync(installPath, fsConstants.R_OK);
    return "accessible";
  } catch (e: unknown) {
    const code = (e as NodeJS.ErrnoException | undefined)?.code;
    if (code === "ENOENT") {
      return "missing";
    }
    return "inaccessible";
  }
}

async function reconcileDefinitionAccessState(
  db: PackScannerDb,
  observedIds: ReadonlySet<string>,
  now: string
): Promise<void> {
  const rows = await db.read((client) =>
    client.$queryRawUnsafe<{ id: string; install_path: string | null }[]>(
      `SELECT id, install_path FROM agent_components
       WHERE resolved_state = 'resolved' AND install_path IS NOT NULL`
    )
  );
  for (const row of rows) {
    if (observedIds.has(row.id)) {
      continue;
    }
    const access = classifyDefinitionAccess(row.install_path);
    if (access === "accessible") {
      continue;
    }
    await db.write((client) =>
      client.$executeRawUnsafe(
        `UPDATE agent_components
           SET resolved_state = $1, last_seen_at = $2
         WHERE id = $3`,
        access,
        now,
        row.id
      )
    );
  }
}

export async function collectDefinitionContent(
  db: PackScannerDb,
  roots: DefinitionCollectorRoots,
  nowIso: string = new Date().toISOString()
): Promise<DefinitionCollectorSummary> {
  return await applyDiscoveredDefinitions(
    db,
    discoverDefinitions(roots),
    deriveDefinitionApplyContext(roots),
    nowIso
  );
}

export async function applyDiscoveredDefinitions(
  db: PackScannerDb,
  definitions: readonly Omit<DefinitionVariants, "seenHashes">[],
  context: DefinitionApplyContext,
  nowIso: string = new Date().toISOString()
): Promise<DefinitionCollectorSummary> {
  const { homeDir, userScopeRoots } = context;
  const summary: DefinitionCollectorSummary = { upserted: 0, skipped: 0 };
  const observedIds = new Set<string>();
  for (const { primary, variants } of definitions) {
    try {
      await upsertDefinition(db, primary, nowIso, homeDir, userScopeRoots);
      observedIds.add(
        deterministicComponentId(primary.kind, primary.externalId)
      );
      for (const variant of variants) {
        await upsertDefinitionVersion(
          db,
          variant,
          sha256Hex(variant.content),
          nowIso
        );
      }
      summary.upserted += 1;
    } catch (e: unknown) {
      summary.skipped += 1;
      const msg = e instanceof Error ? e.message : String(e);
      gatewayLog.warn(
        "definition-content-collector",
        `failed to upsert ${primary.kind} "${primary.externalId}": ${msg}`
      );
    }
  }
  try {
    await reconcileDefinitionAccessState(db, observedIds, nowIso);
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    gatewayLog.warn(
      "definition-content-collector",
      `failed to reconcile definition access state: ${msg}`
    );
  }
  await drainOwedRevisionRebinds(db, nowIso, (message) =>
    gatewayLog.warn("definition-content-collector", message)
  ).catch((e: unknown) => {
    const msg = e instanceof Error ? e.message : String(e);
    gatewayLog.warn(
      "definition-content-collector",
      `failed to re-bind transcript invocations: ${msg}`
    );
  });
  return summary;
}

export async function collectDefinitionContentFromDefaults(
  db: PackScannerDb
): Promise<DefinitionCollectorSummary> {
  let projectRoots: string[] = [];
  try {
    projectRoots = await getRecentProjectRoots(db);
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    gatewayLog.warn(
      "definition-content-collector",
      `failed to resolve project roots: ${msg}`
    );
  }
  return collectDefinitionContent(
    db,
    resolveDefaultDefinitionScanRoots(projectRoots)
  );
}
