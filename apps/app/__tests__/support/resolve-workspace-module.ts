import { existsSync } from "node:fs";
import path from "node:path";

const WORKSPACE_SPECIFIER = /^@(?:repo|closedloop-ai)\/([^/]+)\/(.+)$/;

export function resolveModuleFile(
  fromFile: string,
  moduleSpecifier: string
): string | undefined {
  const base = moduleSpecifier.startsWith(".")
    ? path.resolve(path.dirname(fromFile), moduleSpecifier)
    : workspaceSubpathBase(fromFile, moduleSpecifier);
  if (!base) {
    return undefined;
  }
  for (const candidate of [
    `${base}.ts`,
    `${base}.tsx`,
    path.join(base, "index.ts"),
    path.join(base, "index.tsx"),
  ]) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

function workspaceSubpathBase(
  fromFile: string,
  moduleSpecifier: string
): string | undefined {
  const match = WORKSPACE_SPECIFIER.exec(moduleSpecifier);
  if (!match) {
    return undefined;
  }
  const [, packageName, subpath] = match;
  const segments = fromFile.split(path.sep);
  const packagesAt = segments.lastIndexOf("packages");
  if (packagesAt !== -1) {
    return path.join(
      segments.slice(0, packagesAt + 1).join(path.sep),
      packageName,
      subpath
    );
  }
  const appsAt = segments.lastIndexOf("apps");
  if (appsAt === -1) {
    return undefined;
  }
  return path.join(
    segments.slice(0, appsAt).join(path.sep),
    "packages",
    packageName,
    subpath
  );
}
