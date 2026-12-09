// @ts-check
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  renderBuildInfoSource,
  resolveAppVersion,
  writeBuildInfoIfChanged,
} from "./write-build-info-lib.mjs";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.join(scriptDir, "..");
const outFile = path.join(appDir, "src", "shared", "build-info.ts");
const packageJsonFile = path.join(appDir, "package.json");

const outDisplayPath = "src/shared/build-info.ts";

const commitHash = execFileSync("git", ["rev-parse", "HEAD"], {
  cwd: appDir,
  encoding: "utf8",
}).trim();

const packageJson = JSON.parse(readFileSync(packageJsonFile, "utf8"));

const contents = renderBuildInfoSource({
  commitHash,
  appVersion: resolveAppVersion(packageJson),
});

const result = writeBuildInfoIfChanged({
  outFile,
  contents,
  displayPath: outDisplayPath,
});

process.stdout.write(result.message);
