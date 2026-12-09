import path from "node:path";
import {
  AgentComponentKind,
  Harness,
} from "@repo/api/src/types/agent-component";
import { ComponentScope } from "@repo/api/src/types/component-scope";
import type { InstallableAgentComponentKind } from "../../shared/agent-component-install-contract.js";
import {
  CLAUDE_COMMAND_SUBDIRS,
  CLAUDE_SUBAGENT_SUBDIRS,
  type DefinitionCollectorRoots,
  normalizeScanRoot,
  OPENCODE_AGENT_SUBDIRS,
  OPENCODE_COMMAND_SUBDIRS,
} from "../packs/definition-discovery.js";

export type RecordedInstall = {
  installPath: string | null;
  scope: string | null;
  harness: string | null;
  projectPath: string | null;
};

export type PlannedInstallTarget = {
  path: string;
  root: string;
  scope: string | null;
  harness: Harness | null;
  projectPath: string | null;
  recorded: boolean;
};

export type InstallTargetQuery = {
  kind: InstallableAgentComponentKind;
  componentKey: string;
  harness?: Harness;
};

const SKILL_FILE = "SKILL.md";
const MARKDOWN_EXTENSION = ".md";
const LEADING_SLASH = /^\//;
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const KNOWN_HARNESSES = new Set<string>(Object.values(Harness));

type KindRoot = {
  dir: string;
  projectPath: string | null;
  harness: Harness | null;
  subdirs: readonly string[];
};

export function planInstallTargets(
  query: InstallTargetQuery,
  roots: DefinitionCollectorRoots,
  recorded: readonly RecordedInstall[]
): PlannedInstallTarget[] {
  const kindRoots = rootsForKind(query.kind, roots);
  const recordedTargets = recorded.flatMap((row) =>
    recordedTarget(query.kind, row, kindRoots)
  );
  if (recordedTargets.length > 0) {
    return dedupeByPath(recordedTargets);
  }
  return dedupeByPath(knownTargets(query, roots));
}

export function isStrictlyInside(child: string, parent: string): boolean {
  const relative = path.relative(parent, child);
  return (
    relative.length > 0 &&
    !relative.startsWith("..") &&
    !path.isAbsolute(relative)
  );
}

export function isCanonicalAbsolutePath(candidate: string): boolean {
  return (
    path.isAbsolute(candidate) &&
    !candidate.includes("\0") &&
    path.normalize(candidate) === candidate
  );
}

export function definitionName(
  kind: InstallableAgentComponentKind,
  componentKey: string
): string | null {
  const name =
    kind === AgentComponentKind.Command
      ? componentKey.replace(LEADING_SLASH, "")
      : componentKey;
  return SAFE_NAME.test(name) && !name.includes("..") ? name : null;
}

function rootsForKind(
  kind: InstallableAgentComponentKind,
  roots: DefinitionCollectorRoots
): KindRoot[] {
  const raw =
    kind === AgentComponentKind.Skill
      ? (roots.skillRoots ?? []).map((root) => ({ root, subdirs: [] }))
      : [
          ...(roots.claudeRoots ?? []).map((root) => ({
            root,
            subdirs: collectorSubdirs(kind, Harness.Claude),
          })),
          ...(roots.openCodeRoots ?? []).map((root) => ({
            root,
            subdirs: collectorSubdirs(kind, Harness.Opencode),
          })),
        ];
  return raw.map(({ root, subdirs }) => {
    const normalized = normalizeScanRoot(root);
    return {
      dir: normalized.dir,
      projectPath: normalized.projectPath ?? null,
      harness: normalized.harness ?? null,
      subdirs: normalized.subdirs ?? subdirs,
    };
  });
}

function recordedTarget(
  kind: InstallableAgentComponentKind,
  row: RecordedInstall,
  kindRoots: readonly KindRoot[]
): PlannedInstallTarget[] {
  const filePath = recordedFilePath(kind, row.installPath);
  if (!filePath) {
    return [];
  }
  const root = kindRoots.find((candidate) =>
    kind === AgentComponentKind.Skill
      ? isStrictlyInside(filePath, candidate.dir)
      : candidate.subdirs.some(
          (subdir) =>
            path.dirname(filePath) === path.join(candidate.dir, subdir)
        )
  );
  if (!root) {
    return [];
  }
  return [
    {
      path: filePath,
      root: root.dir,
      scope: row.scope,
      harness: knownHarness(row.harness) ?? root.harness,
      projectPath: row.projectPath ?? root.projectPath,
      recorded: true,
    },
  ];
}

function recordedFilePath(
  kind: InstallableAgentComponentKind,
  installPath: string | null
): string | null {
  if (!(installPath && isCanonicalAbsolutePath(installPath))) {
    return null;
  }
  if (kind === AgentComponentKind.Skill) {
    if (path.basename(installPath) === SKILL_FILE) {
      return installPath;
    }
    return path.extname(installPath) === ""
      ? path.join(installPath, SKILL_FILE)
      : null;
  }
  return path.extname(installPath) === MARKDOWN_EXTENSION ? installPath : null;
}

function knownTargets(
  query: InstallTargetQuery,
  roots: DefinitionCollectorRoots
): PlannedInstallTarget[] {
  const name = definitionName(query.kind, query.componentKey);
  if (!name) {
    return [];
  }
  if (query.kind === AgentComponentKind.Skill) {
    return (roots.skillRoots ?? []).flatMap((raw) => {
      const root = normalizeScanRoot(raw);
      const dir = root.projectPath
        ? path.join(root.projectPath, ".claude", "skills")
        : root.dir;
      return locationTarget(query, {
        root: root.dir,
        file: path.join(dir, name, SKILL_FILE),
        projectPath: root.projectPath ?? null,
        harness: root.harness ?? (root.projectPath ? Harness.Claude : null),
      });
    });
  }
  const subdir = definitionSubdir(query.kind) ?? "";
  const claude = (roots.claudeRoots ?? []).map((raw) => ({
    raw,
    fallbackHarness: Harness.Claude,
  }));
  const openCode = (roots.openCodeRoots ?? []).map((raw) => ({
    raw,
    fallbackHarness: Harness.Opencode,
  }));
  return [...claude, ...openCode].flatMap(({ raw, fallbackHarness }) => {
    const root = normalizeScanRoot(raw);
    return locationTarget(query, {
      root: root.dir,
      file: path.join(root.dir, subdir, `${name}${MARKDOWN_EXTENSION}`),
      projectPath: root.projectPath ?? null,
      harness: root.harness ?? fallbackHarness,
    });
  });
}

function locationTarget(
  query: InstallTargetQuery,
  location: {
    root: string;
    file: string;
    projectPath: string | null;
    harness: Harness | null;
  }
): PlannedInstallTarget[] {
  if (!matchesHarness(query.harness, location.harness)) {
    return [];
  }
  if (!isStrictlyInside(location.file, location.root)) {
    return [];
  }
  return [
    {
      path: location.file,
      root: location.root,
      scope: location.projectPath
        ? ComponentScope.Project
        : ComponentScope.User,
      harness: location.harness,
      projectPath: location.projectPath,
      recorded: false,
    },
  ];
}

function matchesHarness(
  wanted: Harness | undefined,
  location: Harness | null
): boolean {
  if (wanted === undefined || wanted === Harness.Both) {
    return true;
  }
  return location === wanted;
}

function knownHarness(value: string | null): Harness | null {
  return isHarness(value) ? value : null;
}

function isHarness(value: string | null): value is Harness {
  return value !== null && KNOWN_HARNESSES.has(value);
}

function dedupeByPath(
  targets: readonly PlannedInstallTarget[]
): PlannedInstallTarget[] {
  const seen = new Set<string>();
  return targets.filter((target) => {
    if (seen.has(target.path)) {
      return false;
    }
    seen.add(target.path);
    return true;
  });
}

function definitionSubdir(kind: InstallableAgentComponentKind): string | null {
  if (kind === AgentComponentKind.Skill) {
    return null;
  }
  return kind === AgentComponentKind.Subagent ? "agents" : "commands";
}

function collectorSubdirs(
  kind: InstallableAgentComponentKind,
  harness: typeof Harness.Claude | typeof Harness.Opencode
): readonly string[] {
  if (kind === AgentComponentKind.Subagent) {
    return harness === Harness.Claude
      ? CLAUDE_SUBAGENT_SUBDIRS
      : OPENCODE_AGENT_SUBDIRS;
  }
  return harness === Harness.Claude
    ? CLAUDE_COMMAND_SUBDIRS
    : OPENCODE_COMMAND_SUBDIRS;
}
