import fs from "node:fs";
import path from "node:path";
import { expandHomePath } from "../shared/path-utils.js";

export function canonicalizePathForPolicy(inputPath: string): string {
  const absolutePath = path.resolve(expandHomePath(inputPath));
  return resolveWithNearestRealpath(absolutePath);
}

function resolveWithNearestRealpath(absolutePath: string): string {
  try {
    return fs.realpathSync.native(absolutePath);
  } catch {
    const remainder: string[] = [];
    let probe = absolutePath;
    while (true) {
      if (fs.existsSync(probe)) {
        break;
      }
      const parent = path.dirname(probe);
      if (parent === probe) {
        return absolutePath;
      }
      remainder.unshift(path.basename(probe));
      probe = parent;
    }

    try {
      const canonicalBase = fs.realpathSync.native(probe);
      return path.join(canonicalBase, ...remainder);
    } catch {
      return absolutePath;
    }
  }
}
