import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { canonicalizePathForPolicy } from "../../../server/security.js";
import { pathsOverlap } from "../../settings/golden-mode.js";
import { createClaudeCollector } from "../claude/claude-collector.js";
import { createCodexCollector } from "../codex/codex-collector.js";
import { createOpencodeCollector } from "../opencode/opencode-collector.js";
import type { HarnessCollector } from "../types.js";
import {
  assertExhaustiveClassification,
  classifyRawFiles,
  listDossierDirs,
  listDossierRawDirs,
} from "./corpus-layout.js";

export function stageGoldenCorpus(corpusDir: string, stagingDir: string): void {
  assertDisjoint(corpusDir, stagingDir);
  rmSync(stagingDir, { recursive: true, force: true });
  mkdirSync(stagingDir, { recursive: true });
  for (const { sessionId, rawDir } of listDossierRawDirs(corpusDir)) {
    if (!existsSync(rawDir)) {
      throw new Error(
        `golden dossier ${sessionId} has no raw/ directory: ${rawDir}`
      );
    }
    cpSync(rawDir, path.join(stagingDir, sessionId), { recursive: true });
  }
}

export function createGoldenCollectors(stagingDir: string): HarnessCollector[] {
  const claudeMainSources: string[] = [];
  const codexRolloutSources: string[] = [];
  const opencodeDataDirs: string[] = [];

  for (const { sessionId, dir } of listDossierDirs(stagingDir)) {
    const classification = classifyRawFiles(readdirSync(dir), sessionId);
    if (classification.kind === "opencode") {
      if (classification.dbFile !== "opencode.db") {
        throw new Error(
          `golden dossier ${sessionId}: opencode db must be named opencode.db (found ${classification.dbFile})`
        );
      }
      opencodeDataDirs.push(dir);
    } else if (classification.kind === "codex") {
      for (const rollout of classification.rollouts) {
        codexRolloutSources.push(path.join(dir, rollout));
      }
    } else if (classification.kind === "claude") {
      claudeMainSources.push(path.join(dir, classification.main));
    } else {
      assertExhaustiveClassification(classification);
    }
  }

  const collectors: HarnessCollector[] = [];
  if (claudeMainSources.length > 0) {
    collectors.push(
      createClaudeCollector({
        listSources: () => [...claudeMainSources],
        watchRoots: () => [stagingDir],
        desktopSessionsDir: null,
      })
    );
  }
  if (codexRolloutSources.length > 0) {
    collectors.push(
      createCodexCollector({
        listSources: () => [...codexRolloutSources],
        sessionsDir: stagingDir,
        archivedDir: stagingDir,
      })
    );
  }
  if (opencodeDataDirs.length > 0) {
    collectors.push(createOpencodeCollector({ dataDirs: opencodeDataDirs }));
  }
  return collectors;
}

function assertDisjoint(corpusDir: string, stagingDir: string): void {
  const corpus = canonicalizePathForPolicy(corpusDir);
  const staging = canonicalizePathForPolicy(stagingDir);
  if (pathsOverlap(staging, corpus)) {
    throw new Error(
      `golden staging dir must be disjoint from the corpus dir (staging=${staging}, corpus=${corpus})`
    );
  }
}

export function stageGoldenCorpusInto(
  golden: { corpusDir: string } | null,
  userDataPath: string
): string | null {
  if (!golden) {
    return null;
  }
  const stagingDir = path.join(userDataPath, "corpus-staging");
  stageGoldenCorpus(golden.corpusDir, stagingDir);
  return stagingDir;
}
