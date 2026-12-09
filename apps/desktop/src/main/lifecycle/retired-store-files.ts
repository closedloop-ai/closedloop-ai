import fs from "node:fs";
import path from "node:path";

export const RETIRED_STORE_FILE_NAMES = [
  "desktop-job-store",
  "desktop-loop-tokens",
] as const;

export const RETIRED_HOME_FILE_PATHS = [
  path.join(".closedloop", "authorized_keys.json"),
] as const;

type RemoveFile = (filePath: string, options: { force: true }) => void;

export function deleteRetiredStoreFiles(
  userDataDir: string,
  log: (message: string) => void,
  removeFile: RemoveFile = fs.rmSync
): void {
  deleteRetiredFiles(
    userDataDir,
    RETIRED_STORE_FILE_NAMES.map((name) => `${name}.json`),
    log,
    removeFile
  );
}

export function deleteRetiredHomeFiles(
  homeDir: string,
  log: (message: string) => void,
  removeFile: RemoveFile = fs.rmSync
): void {
  deleteRetiredFiles(homeDir, RETIRED_HOME_FILE_PATHS, log, removeFile);
}

function deleteRetiredFiles(
  rootDir: string,
  relativePaths: readonly string[],
  log: (message: string) => void,
  removeFile: RemoveFile
): void {
  for (const relativePath of relativePaths) {
    try {
      removeFile(path.join(rootDir, relativePath), { force: true });
    } catch (error) {
      log(
        `Could not delete retired store file ${relativePath}: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }
}
