import { lstatSync, realpathSync } from "node:fs";
import path from "node:path";
import type { HarnessCollector } from "../types.js";

export function isImportableCollectorSource(
  collector: HarnessCollector,
  source: string
): boolean {
  const sourceRoots = collector.batch ? undefined : collector.sourceRoots?.();
  const roots = sourceRoots ?? collector.watchRoots();
  if (roots.length === 0) {
    return collector.allowUnscopedSourceAdmission === true;
  }
  return isImportableSourcePath(source, roots);
}

export function isImportableSourcePath(
  source: string,
  roots: readonly string[]
): boolean {
  try {
    const stat = lstatSync(source);
    if (!stat.isFile()) {
      return false;
    }
    const realSource = realpathSync.native(source);
    return roots.some((root) => {
      try {
        return isWithinRoot(realSource, realpathSync.native(root));
      } catch {
        return false;
      }
    });
  } catch {
    return false;
  }
}

function isWithinRoot(realSource: string, realRoot: string): boolean {
  const relativePath = path.relative(realRoot, realSource);
  return (
    relativePath === "" ||
    (!(relativePath.startsWith("..") || path.isAbsolute(relativePath)) &&
      relativePath.length > 0)
  );
}
