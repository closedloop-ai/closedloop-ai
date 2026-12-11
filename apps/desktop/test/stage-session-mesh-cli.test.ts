import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { stageSessionMeshCli } from "../scripts/stage-session-mesh-cli.mjs";

const desktopScripts = path.resolve(import.meta.dirname, "..", "scripts");
const TOOL = "fixture-mesh.cjs";
const TOOL_SOURCE = "// built fixture-mesh\n";
const UNBUILT_ERROR = /build @closedloop-ai\/session-mesh first/;

let root: string;
let appDir: string;
let packageDir: string;
let hooksDir: string;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "stage-mesh-cli-"));
  appDir = path.join(root, "apps", "desktop");
  packageDir = path.join(root, "packages", "session-mesh-cli");
  hooksDir = path.join(appDir, "resources", "hooks");
  mkdirSync(hooksDir, { recursive: true });
  mkdirSync(path.join(packageDir, "dist"), { recursive: true });
  writeFileSync(
    path.join(packageDir, "package.json"),
    JSON.stringify({ bin: { "closedloop-mesh": `dist/${TOOL}` } })
  );
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function buildTool() {
  writeFileSync(path.join(packageDir, "dist", TOOL), TOOL_SOURCE);
}

describe("stageSessionMeshCli", () => {
  it("copies the file the package's bin names into resources/hooks", () => {
    buildTool();
    stageSessionMeshCli(appDir, packageDir);
    expect(readFileSync(path.join(hooksDir, TOOL), "utf8")).toBe(TOOL_SOURCE);
  });

  it("refuses an unbuilt package, naming the build step, and stages nothing", () => {
    expect(() => stageSessionMeshCli(appDir, packageDir)).toThrow(
      UNBUILT_ERROR
    );
    expect(readdirSync(hooksDir)).toEqual([]);
  });
});

describe("the build:prereqs entrypoint", () => {
  it("stages the tool from the session-mesh package beside the app", () => {
    buildTool();
    const scripts = path.join(appDir, "scripts");
    mkdirSync(scripts);
    for (const file of [
      "stage-session-mesh-cli.mjs",
      "assert-supported-node.mjs",
    ]) {
      copyFileSync(path.join(desktopScripts, file), path.join(scripts, file));
    }

    execFileSync(process.execPath, [
      path.join(scripts, "stage-session-mesh-cli.mjs"),
    ]);

    expect(readFileSync(path.join(hooksDir, TOOL), "utf8")).toBe(TOOL_SOURCE);
  });
});
