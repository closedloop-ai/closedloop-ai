// @ts-check
import { copyFileSync, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isCliInvocation } from "./assert-supported-node.mjs";

/**
 * @param {string} appDir
 * @param {string} packageDir
 */
export function stageSessionMeshCli(appDir, packageDir) {
  const bin = JSON.parse(
    readFileSync(path.join(packageDir, "package.json"), "utf8")
  ).bin["closedloop-mesh"];
  const tool = path.basename(bin);
  const source = path.join(packageDir, bin);
  if (!existsSync(source)) {
    throw new Error(
      `${tool} not found at ${source}; build @closedloop-ai/session-mesh first`
    );
  }
  copyFileSync(source, path.join(appDir, "resources", "hooks", tool));
}

if (isCliInvocation(import.meta.url)) {
  const appDir = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    ".."
  );
  stageSessionMeshCli(
    appDir,
    path.join(appDir, "..", "..", "packages", "session-mesh-cli")
  );
}
