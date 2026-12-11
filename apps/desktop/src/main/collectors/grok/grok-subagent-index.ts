import fs from "node:fs";
import path from "node:path";
import {
  GROK_SUBAGENT_META_FILE,
  GROK_SUBAGENTS_DIR,
  GROK_UPDATES_FILE,
  getGrokSessionsDir,
} from "./grok-home.js";
import {
  type GrokSubagentMeta,
  grokSubagentMetaSchema,
} from "./grok-schemas.js";

export type GrokSubagentEdge = {
  parentDir: string;
  childDir: string;
  metaPath: string;
};

export type GrokSubagentIndex = {
  parentOf(sessionDir: string): GrokSubagentEdge | null;
  rootDirOf(sessionDir: string): string;
  childDirsOf(sessionDir: string): ReadonlyMap<string, string>;
  invalidate(): void;
};

export type GrokSubagentMetaRead =
  | { metaPath: string; meta: GrokSubagentMeta }
  | { metaPath: string; meta: null };

export function createGrokSubagentIndex(
  sessionsRoot: () => string = getGrokSessionsDir
): GrokSubagentIndex {
  let cache: BuiltIndex | null = null;
  const current = (): BuiltIndex => {
    const root = sessionsRoot();
    const fingerprint = groupFingerprint(root);
    if (cache?.root !== root || cache.fingerprint !== fingerprint) {
      cache = buildIndex(root, fingerprint);
    }
    return cache;
  };
  return {
    parentOf: (sessionDir) =>
      current().edgeByChildDir.get(path.resolve(sessionDir)) ?? null,
    rootDirOf(sessionDir) {
      const { edgeByChildDir } = current();
      let dir = path.resolve(sessionDir);
      const seen = new Set([dir]);
      let edge = edgeByChildDir.get(dir);
      while (edge && !seen.has(edge.parentDir)) {
        dir = edge.parentDir;
        seen.add(dir);
        edge = edgeByChildDir.get(dir);
      }
      return dir;
    },
    childDirsOf: (sessionDir) =>
      current().childrenByParentDir.get(path.resolve(sessionDir)) ??
      EMPTY_CHILDREN,
    invalidate() {
      cache = null;
    },
  };
}

export function readGrokSubagentMetas(
  sessionDir: string
): GrokSubagentMetaRead[] {
  const subagentsDir = path.join(sessionDir, GROK_SUBAGENTS_DIR);
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(subagentsDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const reads: GrokSubagentMetaRead[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }
    const metaPath = path.join(
      subagentsDir,
      entry.name,
      GROK_SUBAGENT_META_FILE
    );
    reads.push({ metaPath, meta: readMeta(metaPath) });
  }
  return reads;
}

const EMPTY_CHILDREN: ReadonlyMap<string, string> = new Map();

type BuiltIndex = {
  root: string;
  fingerprint: string;
  edgeByChildDir: Map<string, GrokSubagentEdge>;
  childrenByParentDir: Map<string, Map<string, string>>;
};

function buildIndex(root: string, fingerprint: string): BuiltIndex {
  const sessionDirs = listSessionDirs(root);
  const dirById = new Map<string, string>();
  for (const dir of sessionDirs) {
    const id = path.basename(dir);
    if (!dirById.has(id)) {
      dirById.set(id, dir);
    }
  }
  const edgeByChildDir = new Map<string, GrokSubagentEdge>();
  const childrenByParentDir = new Map<string, Map<string, string>>();
  for (const parentDir of sessionDirs) {
    if (isFoldingParent(parentDir)) {
      addEdges(parentDir, dirById, edgeByChildDir, childrenByParentDir);
    }
  }
  return { root, fingerprint, edgeByChildDir, childrenByParentDir };
}

function isFoldingParent(dir: string): boolean {
  return (
    fs.existsSync(path.join(dir, GROK_SUBAGENTS_DIR)) &&
    fs.existsSync(path.join(dir, GROK_UPDATES_FILE))
  );
}

function addEdges(
  parentDir: string,
  dirById: ReadonlyMap<string, string>,
  edgeByChildDir: Map<string, GrokSubagentEdge>,
  childrenByParentDir: Map<string, Map<string, string>>
): void {
  for (const { metaPath, meta } of readGrokSubagentMetas(parentDir)) {
    const childId = meta?.child_session_id;
    const childDir = childId
      ? resolveChildDir(parentDir, childId, dirById)
      : null;
    if (
      !(childId && childDir) ||
      childDir === parentDir ||
      edgeByChildDir.has(childDir)
    ) {
      continue;
    }
    edgeByChildDir.set(childDir, { parentDir, childDir, metaPath });
    const children =
      childrenByParentDir.get(parentDir) ?? new Map<string, string>();
    children.set(childId, childDir);
    childrenByParentDir.set(parentDir, children);
  }
}

function resolveChildDir(
  parentDir: string,
  childId: string,
  dirById: ReadonlyMap<string, string>
): string | null {
  const sibling = path.join(path.dirname(parentDir), childId);
  if (path.basename(sibling) === childId && fs.existsSync(sibling)) {
    return sibling;
  }
  return dirById.get(childId) ?? null;
}

function readMeta(metaPath: string): GrokSubagentMeta | null {
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(metaPath, "utf8"));
  } catch {
    return null;
  }
  const parsed = grokSubagentMetaSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

function listSessionDirs(root: string): string[] {
  const out: string[] = [];
  for (const group of childDirectories(root)) {
    for (const session of childDirectories(group)) {
      out.push(session);
    }
  }
  return out;
}

function childDirectories(dir: string): string[] {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => path.resolve(dir, entry.name));
  } catch {
    return [];
  }
}

function groupFingerprint(root: string): string {
  const parts: string[] = [];
  for (const group of childDirectories(root)) {
    try {
      parts.push(`${group}:${fs.statSync(group).mtimeMs}`);
    } catch {
      parts.push(`${group}:gone`);
    }
  }
  return parts.join(FINGERPRINT_DELIMITER);
}

const FINGERPRINT_DELIMITER = String.fromCharCode(0);
