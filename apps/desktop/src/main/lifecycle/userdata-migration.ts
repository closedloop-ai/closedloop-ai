import {
  existsSync,
  readdirSync,
  renameSync,
  rmdirSync,
  statSync,
} from "node:fs";
import path from "node:path";
import {
  DesktopProfileKind,
  resolveDesktopProfileKind,
} from "../logging/main-log-location.js";

export const LEGACY_DESKTOP_USER_DATA_DIR_NAME = "ClosedLoop" as const;

export type UserDataMigrationResult =
  | "migrated"
  | "migrated-replaced-empty-target"
  | "skipped-no-legacy-dir"
  | "skipped-target-exists"
  | "skipped-target-has-data"
  | "skipped-same-path"
  | "skipped-user-data-redirected";

type UserDataMigrationDeps = {
  appDataPath: string;
  userDataPath: string;
  appName: string;
  legacyDirName?: string;
  exists?: (targetPath: string) => boolean;
  sameFile?: (a: string, b: string) => boolean;
  isEmptyDir?: (targetPath: string) => boolean;
  removeEmptyDir?: (targetPath: string) => void;
  rename?: (from: string, to: string) => void;
  log?: (message: string) => void;
};

export function migrateLegacyUserDataDirectory(
  deps: UserDataMigrationDeps
): UserDataMigrationResult {
  const exists = deps.exists ?? existsSync;
  const sameFile = deps.sameFile ?? defaultSameFile;
  const isEmptyDir = deps.isEmptyDir ?? defaultIsEmptyDir;
  const removeEmptyDir = deps.removeEmptyDir ?? rmdirSync;
  const rename = deps.rename ?? renameSync;
  const log = deps.log ?? (() => undefined);

  const legacyPath = path.join(
    deps.appDataPath,
    deps.legacyDirName ?? LEGACY_DESKTOP_USER_DATA_DIR_NAME
  );
  const newPath = deps.userDataPath;

  if (resolveDesktopProfileKind(deps) === DesktopProfileKind.Redirected) {
    log(
      `userData migration: userData is redirected to ${newPath}; skipping legacy migration`
    );
    return "skipped-user-data-redirected";
  }

  if (legacyPath === newPath) {
    return "skipped-same-path";
  }
  if (!exists(legacyPath)) {
    return "skipped-no-legacy-dir";
  }
  if (exists(newPath)) {
    if (sameFile(legacyPath, newPath)) {
      log(
        `userData migration: legacy and new paths are the same directory (case-insensitive volume); leaving data in place at ${newPath}`
      );
      return "skipped-target-exists";
    }

    if (isEmptyDir(newPath)) {
      removeEmptyDir(newPath);
      rename(legacyPath, newPath);
      log(
        `userData migration: replaced empty userData directory ${newPath} with legacy data from ${legacyPath}`
      );
      return "migrated-replaced-empty-target";
    }

    log(
      `userData migration: WARNING new userData directory ${newPath} already holds data while a legacy directory exists at ${legacyPath}; leaving both untouched (legacy data not migrated)`
    );
    return "skipped-target-has-data";
  }

  rename(legacyPath, newPath);
  log(
    `userData migration: moved legacy userData directory ${legacyPath} -> ${newPath}`
  );
  return "migrated";
}

function defaultSameFile(a: string, b: string): boolean {
  try {
    const statA = statSync(a);
    const statB = statSync(b);
    return statA.dev === statB.dev && statA.ino === statB.ino;
  } catch {
    return false;
  }
}

function defaultIsEmptyDir(targetPath: string): boolean {
  try {
    return readdirSync(targetPath).length === 0;
  } catch {
    return false;
  }
}
