// @ts-check
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { walkBundleClosure } from "./closedloop-cli-closure.mjs";
import { DESKTOP_RUNTIME_CLOSURE } from "./packaging-workspace-deps.mjs";
import { parseJsonFromCommandOutput } from "./stage-packaging-deps-lib.mjs";
import {
  prepareStagedRuntimePatches,
  verifyStagedRuntimePatches,
} from "./stage-packaging-patches.mjs";

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(appDir, "../..");
const distMainDir = path.join(appDir, "dist", "main");
const ENTRIES = ["closedloop.js", "daemon.js"];
const SESSION_MESH_HANDLER = "session-mesh-hook-handler.js";
const SESSION_MESH_TOOL = path.basename(
  JSON.parse(
    readFileSync(
      path.join(
        appDir,
        "..",
        "..",
        "packages",
        "session-mesh-cli",
        "package.json"
      ),
      "utf8"
    )
  ).bin["closedloop-mesh"]
);

const STAGE_WORKSPACE_YAML = `nodeLinker: hoisted
allowBuilds:
  protobufjs: true
supportedArchitectures:
  os:
    - darwin
    - linux
  cpu:
    - arm64
    - x64
  libc:
    - glibc
`;

/** @param {string} file @param {readonly string[]} args @param {string} cwd */
function run(file, args, cwd) {
  const result = spawnSync(file, args, { cwd, stdio: "inherit" });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`${file} ${args.join(" ")} exited ${result.status}`);
  }
}

function readInstalledDependencies() {
  const output = execFileSync(
    "pnpm",
    [
      "list",
      "--prod",
      "--json",
      "--depth",
      "0",
      "--silent",
      "--loglevel=error",
    ],
    { cwd: appDir, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }
  );
  const projects =
    /** @type {{ path: string, dependencies?: Record<string, { version?: string, resolved?: string }> }[]} */ (
      parseJsonFromCommandOutput(output)
    );
  const project = projects.find((entry) => entry.path === appDir);
  if (!project?.dependencies) {
    throw new Error(`pnpm list reported no dependencies for ${appDir}`);
  }
  return project.dependencies;
}

/** @param {string} packageName @param {string} tarballDir */
function packWorkspaceMember(packageName, tarballDir) {
  const member = DESKTOP_RUNTIME_CLOSURE.find(
    (entry) => entry.packageName === packageName
  );
  if (!member) {
    return null;
  }
  const before = new Set(readdirSync(tarballDir));
  run(
    "pnpm",
    [
      "--dir",
      path.join(repoRoot, "packages", member.packageDir),
      "pack",
      "--pack-destination",
      tarballDir,
    ],
    repoRoot
  );
  const created = readdirSync(tarballDir).find((name) => !before.has(name));
  if (!created) {
    throw new Error(`pnpm pack created no tarball for ${packageName}`);
  }
  return `file:${path.join(tarballDir, created)}`;
}

/**
 * @param {readonly string[]} packages
 * @param {string} tarballDir
 */
function resolveStageDependencies(packages, tarballDir) {
  const manifest = JSON.parse(
    readFileSync(path.join(appDir, "package.json"), "utf8")
  );
  const installed = readInstalledDependencies();
  /** @type {Record<string, string>} */
  const dependencies = {};
  for (const name of packages) {
    const declared = manifest.dependencies?.[name];
    if (declared === undefined) {
      throw new Error(
        `The bundle imports ${name}, which apps/desktop does not declare.`
      );
    }
    const spec =
      packWorkspaceMember(name, tarballDir) ??
      installed[name]?.resolved ??
      installed[name]?.version;
    if (spec === undefined) {
      throw new Error(`${name} is not installed in apps/desktop.`);
    }
    dependencies[name] = spec;
  }
  return { dependencies, version: manifest.version };
}

/** @param {string} installDir @param {readonly string[]} files */
function copyBundle(installDir, files) {
  const target = path.join(installDir, "dist", "main");
  for (const file of files) {
    const destination = path.join(target, file);
    mkdirSync(path.dirname(destination), { recursive: true });
    cpSync(path.join(distMainDir, file), destination);
  }
  const assets = path.join(distMainDir, "chunks");
  if (existsSync(assets)) {
    cpSync(assets, path.join(target, "chunks"), {
      recursive: true,
      filter: (source) => !source.endsWith(".map"),
    });
  }
  const hooks = path.join(installDir, "resources", "hooks");
  mkdirSync(hooks, { recursive: true });
  for (const file of [SESSION_MESH_HANDLER, SESSION_MESH_TOOL]) {
    cpSync(
      path.join(appDir, "resources", "hooks", file),
      path.join(hooks, file)
    );
  }
  mkdirSync(path.join(installDir, "bin"), { recursive: true });
  const launcher = path.join(installDir, "bin", "closedloop.mjs");
  cpSync(path.join(appDir, "bin", "closedloop.mjs"), launcher);
  chmodSync(launcher, 0o755);
}

/** @param {string} installDir */
function removeInstallerState(installDir) {
  for (const entry of [
    "patches",
    "pnpm-lock.yaml",
    "pnpm-workspace.yaml",
    "node_modules/.pnpm",
    "node_modules/.modules.yaml",
    "node_modules/.pnpm-workspace-state-v1.json",
  ]) {
    rmSync(path.join(installDir, entry), { recursive: true, force: true });
  }
}

function createStage() {
  if (!existsSync(path.join(distMainDir, "closedloop.js"))) {
    throw new Error(
      "dist/main/closedloop.js is missing. Run the main build first."
    );
  }
  const closure = walkBundleClosure({
    entries: ENTRIES,
    readFile: (file) => readFileSync(path.join(distMainDir, file), "utf8"),
  });
  const stageRoot = mkdtempSync(
    path.join(os.tmpdir(), "closedloop-cli-stage-")
  );
  const tarballDir = path.join(stageRoot, "workspace-tarballs");
  mkdirSync(tarballDir);
  const { dependencies, version } = resolveStageDependencies(
    closure.packages,
    tarballDir
  );
  const directoryName = `closedloop-${version}`;
  const installDir = path.join(stageRoot, directoryName);
  mkdirSync(installDir);
  writeFileSync(
    path.join(installDir, "package.json"),
    `${JSON.stringify(
      {
        name: "closedloop",
        version,
        private: true,
        type: "module",
        bin: { closedloop: "bin/closedloop.mjs" },
        dependencies,
      },
      null,
      2
    )}\n`
  );
  writeFileSync(
    path.join(installDir, "pnpm-workspace.yaml"),
    STAGE_WORKSPACE_YAML
  );
  return { stageRoot, installDir, directoryName, version, closure };
}

const stage = createStage();
run(
  "pnpm",
  [
    "install",
    "--prod",
    "--lockfile-only",
    "--ignore-scripts",
    "--prefer-offline",
    "--no-frozen-lockfile",
  ],
  stage.installDir
);
const patches = await prepareStagedRuntimePatches(repoRoot, stage.installDir);
run(
  "pnpm",
  ["install", "--prod", "--prefer-offline", "--no-frozen-lockfile"],
  stage.installDir
);
await verifyStagedRuntimePatches(stage.installDir, patches);
removeInstallerState(stage.installDir);
copyBundle(stage.installDir, stage.closure.files);

const outDir = path.join(appDir, "dist");
const tarball = path.join(outDir, `${stage.directoryName}.tar.gz`);
run(
  "tar",
  ["-czf", tarball, "-C", stage.stageRoot, stage.directoryName],
  appDir
);
rmSync(stage.stageRoot, { recursive: true, force: true });
const sha256 = createHash("sha256").update(readFileSync(tarball)).digest("hex");
process.stdout.write(
  `${JSON.stringify({ tarball, sha256, version: stage.version, files: stage.closure.files.length, packages: stage.closure.packages })}\n`
);
