import {
  closeSync,
  constants as fsConstants,
  fstatSync,
  openSync,
  readdirSync,
  readFileSync,
  type Stats,
  statSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { Harness } from "@repo/api/src/types/agent-component";
import { normalizeCommandComponentKey } from "@repo/lib/sessions/command-user-turn-id";
import { isTccProtectedPath } from "../../shared/sandbox-policy.js";
import { isImportableSourcePath } from "../collectors/engine/source-admission.js";
import { getOpenCodeConfigHome } from "../collectors/opencode/opencode-home.js";
import { resolveClaudeHome, resolveCodexHome } from "./claude-home.js";
import {
  type DefinitionVariants,
  foldDiscovered,
} from "./definition-variant-fold.js";
import {
  findSkillFiles,
  parseSkillFrontmatter,
  safeReadFile,
} from "./skill-files.js";

export type DefinitionScanRoot =
  | string
  | {
      dir: string;
      projectPath?: string;
      harness?: Harness;
      subdirs?: readonly string[];
    };

export type DefinitionCollectorRoots = {
  skillRoots?: readonly DefinitionScanRoot[];
  claudeRoots?: readonly DefinitionScanRoot[];
  openCodeRoots?: readonly DefinitionScanRoot[];
  homeDir?: string;
};

export type DefinitionScanRoots = Omit<DefinitionCollectorRoots, "homeDir">;

export type DefinitionApplyContext = {
  homeDir: string;
  userScopeRoots: string[];
};

const LEADING_DOT_MD = /\.md$/i;

export const CLAUDE_SUBAGENT_SUBDIRS = ["agents"] as const;
export const CLAUDE_COMMAND_SUBDIRS = ["commands"] as const;
export const OPENCODE_AGENT_SUBDIRS = ["agents", "agent"] as const;
export const OPENCODE_COMMAND_SUBDIRS = ["commands", "command"] as const;

export function normalizeScanRoot(root: DefinitionScanRoot): {
  dir: string;
  projectPath?: string;
  harness?: Harness;
  subdirs?: readonly string[];
} {
  return typeof root === "string" ? { dir: root } : root;
}

function listMarkdownFiles(dir: string): string[] {
  if (isTccProtectedPath(dir)) {
    return [];
  }
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isFile() && LEADING_DOT_MD.test(e.name))
      .map((e) => path.join(dir, e.name));
  } catch {
    return [];
  }
}

export function readContainedDefinition(
  candidatePath: string,
  rootDir: string
): { content: string; stat: Stats } | null {
  if (isTccProtectedPath(candidatePath)) {
    return null;
  }
  if (!isImportableSourcePath(candidatePath, [rootDir])) {
    return null;
  }
  let fd: number | null = null;
  try {
    // biome-ignore lint/suspicious/noBitwiseOperators: file open flags require bitwise OR
    const flags = fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW;
    fd = openSync(candidatePath, flags);
    const before = fstatSync(fd);
    if (!before.isFile()) {
      return null;
    }
    const content = readFileSync(fd, "utf8");
    const after = fstatSync(fd);
    if (
      before.dev !== after.dev ||
      before.ino !== after.ino ||
      before.size !== after.size ||
      before.mtimeMs !== after.mtimeMs
    ) {
      return null;
    }
    const resolved = statSync(candidatePath);
    if (
      !isImportableSourcePath(candidatePath, [rootDir]) ||
      resolved.dev !== after.dev ||
      resolved.ino !== after.ino
    ) {
      return null;
    }
    return { content, stat: after };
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

function discoverSkills(
  roots: readonly DefinitionScanRoot[]
): DefinitionVariants[] {
  const byId = new Map<string, DefinitionVariants>();
  for (const rawRoot of roots) {
    const { dir, projectPath, harness } = normalizeScanRoot(rawRoot);
    for (const file of findSkillFiles(dir)) {
      const content = safeReadFile(file);
      if (content === null) {
        continue;
      }
      const meta = parseSkillFrontmatter(content) ?? {};
      const name = meta.name || path.basename(path.dirname(file));
      if (!name) {
        continue;
      }
      foldDiscovered(byId, {
        kind: "skill",
        externalId: name,
        name,
        installPath: file,
        content,
        projectPath,
        harness: harness ?? null,
      });
    }
  }
  return [...byId.values()];
}

function withSubdirs(
  root: DefinitionScanRoot,
  subdirs: readonly string[]
): DefinitionScanRoot {
  const normalized = normalizeScanRoot(root);
  return { ...normalized, subdirs: normalized.subdirs ?? subdirs };
}

function discoverClaudeDir(
  claudeDirs: readonly DefinitionScanRoot[],
  subdirs: readonly string[],
  kind: "subagent" | "command"
): DefinitionVariants[] {
  const byId = new Map<string, DefinitionVariants>();
  for (const rawRoot of claudeDirs) {
    const {
      dir: claudeDir,
      projectPath,
      harness,
      subdirs: rootSubdirs,
    } = normalizeScanRoot(rawRoot);
    const files = (rootSubdirs ?? subdirs).flatMap((subdir) =>
      listMarkdownFiles(path.join(claudeDir, subdir))
    );
    for (const file of files) {
      const read = readContainedDefinition(file, claudeDir);
      if (read === null) {
        continue;
      }
      const content = read.content;
      const meta = parseSkillFrontmatter(content) ?? {};
      const baseName =
        meta.name || path.basename(file).replace(LEADING_DOT_MD, "");
      if (!baseName) {
        continue;
      }
      const externalId =
        kind === "command" ? normalizeCommandComponentKey(baseName) : baseName;
      foldDiscovered(byId, {
        kind,
        externalId,
        name: kind === "command" ? externalId : baseName,
        installPath: file,
        content,
        projectPath,
        harness: harness ?? null,
      });
    }
  }
  return [...byId.values()];
}

export function discoverDefinitions(
  roots: DefinitionCollectorRoots
): DefinitionVariants[] {
  const skillRoots = roots.skillRoots ?? [];
  const claudeRoots = roots.claudeRoots ?? [];
  const openCodeRoots = roots.openCodeRoots ?? [];
  const openCodeSubagentRoots = openCodeRoots.map((root) =>
    withSubdirs(root, OPENCODE_AGENT_SUBDIRS)
  );
  const openCodeCommandRoots = openCodeRoots.map((root) =>
    withSubdirs(root, OPENCODE_COMMAND_SUBDIRS)
  );
  return [
    ...discoverSkills(skillRoots),
    ...discoverClaudeDir(
      [...claudeRoots, ...openCodeSubagentRoots],
      CLAUDE_SUBAGENT_SUBDIRS,
      "subagent"
    ),
    ...discoverClaudeDir(
      [...claudeRoots, ...openCodeCommandRoots],
      CLAUDE_COMMAND_SUBDIRS,
      "command"
    ),
  ];
}

export function resolveDefaultDefinitionScanRoots(
  recentProjectRoots: readonly string[]
): DefinitionCollectorRoots {
  const projectRoots = recentProjectRoots.filter(
    (root) => !isTccProtectedPath(root)
  );
  return {
    skillRoots: [
      {
        dir: path.join(resolveClaudeHome(), "skills"),
        harness: Harness.Claude,
      },
      { dir: path.join(resolveCodexHome(), "skills"), harness: Harness.Codex },
      ...projectRoots.map((root) => ({ dir: root, projectPath: root })),
    ],
    claudeRoots: [
      { dir: resolveClaudeHome(), harness: Harness.Claude },
      ...projectRoots.map((root) => ({
        dir: path.join(root, ".claude"),
        projectPath: root,
      })),
    ],
    openCodeRoots: [
      { dir: getOpenCodeConfigHome(), harness: Harness.Opencode },
      ...projectRoots.map((root) => ({
        dir: path.join(root, ".opencode"),
        projectPath: root,
        harness: Harness.Opencode,
      })),
    ],
  };
}

export function deriveDefinitionApplyContext(
  roots: DefinitionCollectorRoots
): DefinitionApplyContext {
  return {
    homeDir: roots.homeDir ?? os.homedir(),
    userScopeRoots: (roots.openCodeRoots ?? [])
      .map((root) => normalizeScanRoot(root))
      .filter((root) => !root.projectPath)
      .map((root) => root.dir),
  };
}

export type DefinitionRootsResolution = {
  scanRoots: DefinitionCollectorRoots;
  context: DefinitionApplyContext;
};

export function resolveDefinitionRoots(
  projectRoots: readonly string[]
): DefinitionRootsResolution {
  const scanRoots = resolveDefaultDefinitionScanRoots(projectRoots);
  return { scanRoots, context: deriveDefinitionApplyContext(scanRoots) };
}
