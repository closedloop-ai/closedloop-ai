import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  classifyAccessError,
  PathReadability,
} from "../../util/path-readability.js";

export type FileAccessBlock = {
  harness: string;
  path: string;
};

export type HarnessScanRoot = { harness: string; roots: string[] };

export function checkPathReadable(root: string): PathReadability {
  try {
    fs.opendirSync(root).closeSync();
    return PathReadability.Readable;
  } catch (error) {
    return classifyAccessError(error);
  }
}

export function probeFileAccessBlocks(
  scanRoots: HarnessScanRoot[],
  checkReadable: (root: string) => PathReadability = checkPathReadable
): FileAccessBlock[] {
  const blocks: FileAccessBlock[] = [];
  for (const { harness, roots } of scanRoots) {
    const blockedRoot = roots.find(
      (root) => checkReadable(root) === PathReadability.Blocked
    );
    if (blockedRoot !== undefined) {
      blocks.push({ harness, path: abbreviateHomePath(blockedRoot) });
    }
  }
  return blocks;
}

export function abbreviateHomePath(absolute: string): string {
  const home = os.homedir();
  if (!home) {
    return absolute;
  }
  if (absolute === home) {
    return "~";
  }
  if (absolute.startsWith(`${home}${path.sep}`)) {
    return `~${absolute.slice(home.length)}`;
  }
  return absolute;
}

export function checkFilePresence(filePath: string): PathReadability {
  try {
    fs.statSync(filePath);
    return PathReadability.Readable;
  } catch (error) {
    return classifyAccessError(error);
  }
}

export async function checkPathReadableAsync(
  root: string
): Promise<PathReadability> {
  try {
    const dir = await fs.promises.opendir(root);
    await dir.close();
    return PathReadability.Readable;
  } catch (error) {
    return classifyAccessError(error);
  }
}
