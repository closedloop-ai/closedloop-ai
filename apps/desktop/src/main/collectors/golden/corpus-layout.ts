import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const NON_DOSSIER_DIRS: ReadonlySet<string> = new Set([
  "_templates",
  "collection-kit",
  "node_modules",
  "contract-fixtures",
  "reports",
]);

export type DossierDir = {
  sessionId: string;
  dir: string;
};

export type DossierRawDir = DossierDir & {
  rawDir: string;
  serverDir: string;
};

export function listDossierDirs(root: string): DossierDir[] {
  if (!existsSync(root)) {
    return [];
  }
  const dirs: DossierDir[] = [];
  for (const name of readdirSync(root).sort()) {
    const dir = join(root, name);
    if (
      NON_DOSSIER_DIRS.has(name) ||
      name.startsWith(".") ||
      !statSync(dir).isDirectory()
    ) {
      continue;
    }
    dirs.push({ sessionId: name, dir });
  }
  return dirs;
}

export function listDossierRawDirs(corpusDir: string): DossierRawDir[] {
  return listDossierDirs(corpusDir).map((d) => ({
    ...d,
    rawDir: join(d.dir, "raw"),
    serverDir: join(d.dir, "server"),
  }));
}

const SQLITE_SIDECAR_SUFFIX = /-(wal|shm|journal)$/;

export function findSqliteSidecars(corpusDir: string): string[] {
  const found: string[] = [];
  for (const { rawDir } of listDossierRawDirs(corpusDir)) {
    if (!existsSync(rawDir)) {
      continue;
    }
    for (const entry of readdirSync(rawDir).sort()) {
      if (SQLITE_SIDECAR_SUFFIX.test(entry)) {
        found.push(join(rawDir, entry));
      }
    }
  }
  return found;
}

export type RawFileClassification =
  | { kind: "opencode"; dbFile: string }
  | { kind: "codex"; parent: string; rollouts: string[] }
  | { kind: "claude"; main: string };

export function classifyRawFiles(
  files: readonly string[],
  sessionId: string
): RawFileClassification {
  const sorted = [...files].sort();

  const dbFile = sorted.find((f) => f.endsWith(".db"));
  if (dbFile) {
    return { kind: "opencode", dbFile };
  }

  const rollouts = sorted.filter(
    (f) => f.startsWith("rollout-") && f.endsWith(".jsonl")
  );
  if (rollouts.length > 0) {
    const parent = rollouts.find((f) => f.includes(sessionId));
    if (!parent) {
      throw new Error(
        `${sessionId}: no parent rollout matching the full session id`
      );
    }
    return { kind: "codex", parent, rollouts };
  }

  const main = `${sessionId}.jsonl`;
  if (!sorted.includes(main)) {
    throw new Error(`${sessionId}: expected raw/${main} for a claude dossier`);
  }
  return { kind: "claude", main };
}

export function assertExhaustiveClassification(classification: never): never {
  throw new Error(
    `unrecognised raw-file classification kind: ${(classification as RawFileClassification).kind}`
  );
}
