import fs from "node:fs";
import path from "node:path";
import { canonicalizePathForPolicy } from "../../server/security.js";
import { expandHomePath } from "../../shared/path-utils.js";

export const GOLDEN_MODE_ENV_VAR = "CLOSEDLOOP_GOLDEN_MODE";
export const GOLDEN_CORPUS_DIR_ENV_VAR = "CLOSEDLOOP_GOLDEN_CORPUS_DIR";
export const GOLDEN_USER_DATA_DIR_ENV_VAR = "CLOSEDLOOP_GOLDEN_USER_DATA_DIR";

const GOLDEN_MODE_ENABLE_VALUES = new Set(["1", "true", "yes"]);

export type GoldenModeConfig = {
  corpusDir: string;
  userDataDir: string;
};

export type ResolveGoldenModeConfigContext = {
  realUserDataDir: string;
};

export class GoldenModeConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GoldenModeConfigError";
  }
}

export function resolveGoldenModeConfig(
  env: NodeJS.ProcessEnv,
  { realUserDataDir }: ResolveGoldenModeConfigContext
): GoldenModeConfig | null {
  const flag = env[GOLDEN_MODE_ENV_VAR]?.trim().toLowerCase();
  if (!(flag && GOLDEN_MODE_ENABLE_VALUES.has(flag))) {
    return null;
  }

  const corpusDirRaw = env[GOLDEN_CORPUS_DIR_ENV_VAR]?.trim();
  if (!corpusDirRaw) {
    throw new GoldenModeConfigError(goldenModeConfigErrors.corpusDirNotSet());
  }
  const userDataDirRaw = env[GOLDEN_USER_DATA_DIR_ENV_VAR]?.trim();
  if (!userDataDirRaw) {
    throw new GoldenModeConfigError(goldenModeConfigErrors.userDataDirNotSet());
  }

  const corpusExpanded = expandHomePath(corpusDirRaw);
  if (!path.isAbsolute(corpusExpanded)) {
    throw new GoldenModeConfigError(
      goldenModeConfigErrors.corpusDirNotAbsolute(corpusDirRaw)
    );
  }
  const userDataExpanded = expandHomePath(userDataDirRaw);
  if (!path.isAbsolute(userDataExpanded)) {
    throw new GoldenModeConfigError(
      goldenModeConfigErrors.userDataDirNotAbsolute(userDataDirRaw)
    );
  }

  const corpusDir = canonicalizePathForPolicy(corpusExpanded);
  let corpusStat: fs.Stats;
  try {
    corpusStat = fs.statSync(corpusDir);
  } catch {
    throw new GoldenModeConfigError(
      goldenModeConfigErrors.corpusDirMissing(corpusDir)
    );
  }
  if (!corpusStat.isDirectory()) {
    throw new GoldenModeConfigError(
      goldenModeConfigErrors.corpusDirNotADirectory(corpusDir)
    );
  }

  const userDataDir = canonicalizePathForPolicy(userDataExpanded);
  const realUserData = canonicalizePathForPolicy(realUserDataDir);

  if (pathsOverlap(userDataDir, realUserData)) {
    throw new GoldenModeConfigError(
      goldenModeConfigErrors.userDataDirOverlapsRealProfile(
        userDataDir,
        realUserData
      )
    );
  }
  if (pathsOverlap(userDataDir, corpusDir)) {
    throw new GoldenModeConfigError(
      goldenModeConfigErrors.userDataDirOverlapsCorpus(userDataDir, corpusDir)
    );
  }

  try {
    fs.mkdirSync(userDataDir, { recursive: true });
  } catch (error) {
    const reason = error instanceof Error ? error.message : "unknown error";
    throw new GoldenModeConfigError(
      goldenModeConfigErrors.userDataDirNotCreatable(userDataDir, reason)
    );
  }

  return { corpusDir, userDataDir };
}

export function pathsOverlap(a: string, b: string): boolean {
  return a === b || isContainedBy(a, b) || isContainedBy(b, a);
}

function isContainedBy(child: string, parent: string): boolean {
  const prefix = parent.endsWith(path.sep) ? parent : `${parent}${path.sep}`;
  return child.startsWith(prefix);
}

export const goldenModeConfigErrors = {
  corpusDirNotSet: () =>
    `${GOLDEN_MODE_ENV_VAR} is enabled but ${GOLDEN_CORPUS_DIR_ENV_VAR} is not set.`,
  userDataDirNotSet: () =>
    `${GOLDEN_MODE_ENV_VAR} is enabled but ${GOLDEN_USER_DATA_DIR_ENV_VAR} is not set.`,
  corpusDirNotAbsolute: (rawValue: string) =>
    `${GOLDEN_CORPUS_DIR_ENV_VAR} must be an absolute path (got: ${rawValue})`,
  userDataDirNotAbsolute: (rawValue: string) =>
    `${GOLDEN_USER_DATA_DIR_ENV_VAR} must be an absolute path (got: ${rawValue})`,
  corpusDirMissing: (corpusDir: string) =>
    `${GOLDEN_CORPUS_DIR_ENV_VAR} does not exist: ${corpusDir}`,
  corpusDirNotADirectory: (corpusDir: string) =>
    `${GOLDEN_CORPUS_DIR_ENV_VAR} is not a directory: ${corpusDir}`,
  userDataDirOverlapsRealProfile: (userDataDir: string, realUserData: string) =>
    `${GOLDEN_USER_DATA_DIR_ENV_VAR} (${userDataDir}) must not equal, contain, or be contained by the real user data directory (${realUserData}).`,
  userDataDirOverlapsCorpus: (userDataDir: string, corpusDir: string) =>
    `${GOLDEN_USER_DATA_DIR_ENV_VAR} (${userDataDir}) must not overlap ${GOLDEN_CORPUS_DIR_ENV_VAR} (${corpusDir}).`,
  userDataDirNotCreatable: (userDataDir: string, reason: string) =>
    `${GOLDEN_USER_DATA_DIR_ENV_VAR} could not be created (${userDataDir}): ${reason}`,
};
