// @ts-check

import { existsSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

export const USER_DATA_FLAG = "--user-data";

export const AGENT_DASHBOARD_STORAGE_DIRNAME = "agent-dashboard.pgdata";

export const AGENT_DASHBOARD_STORAGE_MODE = "sqlite";

/**
 * `--user-data <path>`, resolved to an absolute path, or `null` when the flag
 * was not passed at all.
 *
 * A flag with no value THROWS rather than falling back to the platform default:
 * the caller asked about one specific directory, and quietly measuring a
 * different one would report a true number about the wrong machine state.
 *
 * @param {readonly string[]} argv Full `process.argv`, or any argument list.
 * @returns {string | null}
 */
export function parseUserDataArg(argv) {
  const index = argv.indexOf(USER_DATA_FLAG);
  if (index < 0) {
    return null;
  }
  const value = argv[index + 1];
  if (!value) {
    throw new Error(`${USER_DATA_FLAG} requires a path value`);
  }
  return path.resolve(value);
}

/**
 * Recursively total `targetPath`.
 *
 * A file is one file and zero directories; a directory counts itself plus
 * everything beneath it, so an empty directory is `0` files and `1` directory.
 * The caller is responsible for the path existing — see
 * `measureExistingDirectory` for the branch that tolerates absence.
 *
 * @param {string} targetPath
 * @returns {{ bytes: number, files: number, directories: number }}
 */
export function measurePath(targetPath) {
  const stat = statSync(targetPath);
  if (!stat.isDirectory()) {
    return { bytes: stat.size, files: 1, directories: 0 };
  }

  let bytes = 0;
  let files = 0;
  let directories = 1;
  for (const entry of readdirSync(targetPath, { withFileTypes: true })) {
    const child = path.join(targetPath, entry.name);
    const measured = measurePath(child);
    bytes += measured.bytes;
    files += measured.files;
    directories += measured.directories;
  }
  return { bytes, files, directories };
}

/**
 * Measure a target that may legitimately not exist yet.
 *
 * An absent path reports `exists: false` with zeroed counts instead of
 * throwing — "the app has never run here" is an answer, not an error — and is
 * never created on the way to that answer.
 *
 * @param {{ mode: string, path: string }} target
 * @returns {{
 *   mode: string,
 *   path: string,
 *   exists: boolean,
 *   bytes: number,
 *   files: number,
 *   directories: number,
 * }}
 */
export function measureExistingDirectory(target) {
  if (!existsSync(target.path)) {
    return {
      mode: target.mode,
      path: target.path,
      exists: false,
      bytes: 0,
      files: 0,
      directories: 0,
    };
  }

  const measured = measurePath(target.path);
  return {
    mode: target.mode,
    path: target.path,
    exists: true,
    ...measured,
  };
}
