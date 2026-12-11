import { spawnSync } from "node:child_process";
import {
  cp,
  mkdir,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  getPackagingStageAppDir,
  getPackagingStageRoot,
} from "./packaging-stage-path.mjs";
import {
  DESKTOP_RUNTIME_CLOSURE,
  isWorkspaceProtocolSpec,
  resolveWorkspaceDependencyTarget,
} from "./packaging-workspace-deps.mjs";
import {
  assertNoUnresolvedWorkspaceSpecs,
  isBundledWorkspaceDependency,
  parseJsonFromCommandOutput,
  resolveStageDependencySpec,
} from "./stage-packaging-deps-lib.mjs";
import {
  prepareStagedRuntimePatches,
  verifyStagedRuntimePatches,
} from "./stage-packaging-patches.mjs";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(appDir, "../..");
const stageRoot = getPackagingStageRoot();
const stageAppDir = getPackagingStageAppDir();
const buildOutputDir = path.join(appDir, "dist");
const packageJsonFile = path.join(appDir, "package.json");
const repoNpmrcFile = path.join(repoRoot, ".npmrc");
const stageRootPackageJsonFile = path.join(stageRoot, "package.json");
const stageTarballDir = path.join(stageRoot, "workspace-tarballs");
const stageBuildOutputDir = path.join(stageAppDir, "dist");
const stageNpmrcFile = path.join(stageAppDir, ".npmrc");
const stageWorkspaceYamlFile = path.join(stageAppDir, "pnpm-workspace.yaml");
const TARBALL_SLUG_NON_ALNUM_PATTERN = /[^a-zA-Z0-9]+/g;
const TARBALL_SLUG_EDGE_DASH_PATTERN = /^-+|-+$/g;
const STAGE_WORKSPACE_YAML = `nodeLinker: hoisted
allowBuilds:
  protobufjs: true
`;
const workspaceDependencyPackages = new Map(
  DESKTOP_RUNTIME_CLOSURE.map(({ packageName, packageDir }) => [
    packageName,
    path.join(repoRoot, "packages", packageDir),
  ])
);
const packedWorkspacePackageNames = new Set(workspaceDependencyPackages.keys());

async function listTarballs(directory) {
  try {
    return new Set(
      (await readdir(directory)).filter((entry) => entry.endsWith(".tgz"))
    );
  } catch (error) {
    if (error?.code === "ENOENT") {
      return new Set();
    }
    throw error;
  }
}

async function packWorkspaceDependency(dependencyName, packageDir) {
  const before = await listTarballs(stageTarballDir);
  const packResult = spawnSync(
    "pnpm",
    ["--dir", packageDir, "pack", "--pack-destination", stageTarballDir],
    {
      cwd: repoRoot,
      encoding: "utf8",
    }
  );

  if (packResult.error) {
    throw packResult.error;
  }

  if (packResult.status !== 0) {
    process.stderr.write(packResult.stdout ?? "");
    process.stderr.write(packResult.stderr ?? "");
    process.exit(packResult.status ?? 1);
  }

  const after = await listTarballs(stageTarballDir);
  const created = [...after].filter((entry) => !before.has(entry));
  if (created.length !== 1) {
    throw new Error(
      `Expected pnpm pack for ${dependencyName} to create exactly one tarball.`
    );
  }

  return `file:${path.join(stageTarballDir, created[0])}`;
}

function runTar(args) {
  const result = spawnSync("tar", args, { encoding: "utf8" });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    process.stderr.write(result.stdout ?? "");
    process.stderr.write(result.stderr ?? "");
    throw new Error(
      `tar ${args.join(" ")} exited with status ${result.status ?? "unknown"}.`
    );
  }
}

async function stageWorkspaceMemberTarball(
  memberName,
  originalTarballPath,
  sourceProdDependencies,
  memberOriginalTarballSpecs
) {
  const dependencyRewrites = new Map();
  for (const [dependencyKey, sourceSpec] of Object.entries(
    sourceProdDependencies
  )) {
    if (!isWorkspaceProtocolSpec(sourceSpec)) {
      continue;
    }
    const targetName = resolveWorkspaceDependencyTarget(
      dependencyKey,
      sourceSpec
    );
    const targetTarballSpec = memberOriginalTarballSpecs.get(targetName);
    if (!targetTarballSpec) {
      throw new Error(
        `Workspace member ${memberName} depends on ${targetName} (via "${dependencyKey}": "${sourceSpec}"), which is not a packed closure member. Add it to workspaceDependencyPackages.`
      );
    }
    dependencyRewrites.set(dependencyKey, targetTarballSpec);
  }

  if (dependencyRewrites.size === 0) {
    return originalTarballPath;
  }

  const memberSlug = memberName
    .replace(TARBALL_SLUG_NON_ALNUM_PATTERN, "-")
    .replace(TARBALL_SLUG_EDGE_DASH_PATTERN, "");
  const rewriteDir = path.join(stageTarballDir, `.rewrite-${memberSlug}`);
  await rm(rewriteDir, { recursive: true, force: true });
  await mkdir(rewriteDir, { recursive: true });
  runTar(["-xzf", originalTarballPath, "-C", rewriteDir]);

  const packedManifestPath = path.join(rewriteDir, "package", "package.json");
  const packedManifest = JSON.parse(await readFile(packedManifestPath, "utf8"));
  for (const [dependencyKey, fileSpec] of dependencyRewrites) {
    if (packedManifest.dependencies?.[dependencyKey] === undefined) {
      throw new Error(
        `Expected packed tarball for ${memberName} to declare dependency "${dependencyKey}".`
      );
    }
    packedManifest.dependencies[dependencyKey] = fileSpec;
  }
  await writeFile(
    packedManifestPath,
    `${JSON.stringify(packedManifest, null, 2)}\n`
  );

  const rewrittenTarballPath = path.join(
    stageTarballDir,
    `${memberSlug}-staged.tgz`
  );
  runTar(["-czf", rewrittenTarballPath, "-C", rewriteDir, "package"]);
  await rm(rewriteDir, { recursive: true, force: true });
  return rewrittenTarballPath;
}

const installedDependencyResult = spawnSync(
  "pnpm",
  ["list", "--prod", "--json", "--depth", "0", "--silent", "--loglevel=error"],
  {
    cwd: appDir,
    encoding: "utf8",
  }
);

if (installedDependencyResult.error) {
  throw installedDependencyResult.error;
}

if (installedDependencyResult.status !== 0) {
  process.stderr.write(installedDependencyResult.stdout ?? "");
  process.stderr.write(installedDependencyResult.stderr ?? "");
  process.exit(installedDependencyResult.status ?? 1);
}

const installedDependencyTree = parseJsonFromCommandOutput(
  installedDependencyResult.stdout ?? ""
);
const desktopDependencyProject = Array.isArray(installedDependencyTree)
  ? installedDependencyTree.find((project) => project?.path === appDir)
  : undefined;
const installedDependencies = desktopDependencyProject?.dependencies;

if (
  installedDependencies == null ||
  Object.keys(installedDependencies).length === 0
) {
  throw new Error(
    `No installed production dependencies were found for the desktop package at ${appDir}.`
  );
}

await rm(stageRoot, { recursive: true, force: true });
await mkdir(stageAppDir, { recursive: true });
await mkdir(stageTarballDir, { recursive: true });

const packageJson = JSON.parse(await readFile(packageJsonFile, "utf8"));
const declaredProductionDependencyNames = Object.keys(
  packageJson.dependencies ?? {}
);
const unresolvedDeclaredDependencies = declaredProductionDependencyNames.filter(
  (dependencyName) => !(dependencyName in installedDependencies)
);
if (unresolvedDeclaredDependencies.length > 0) {
  throw new Error(
    `Resolved dependency closure is missing declared production dependencies: ${unresolvedDeclaredDependencies.join(", ")}. The wrong workspace project was likely selected from \`pnpm list\`.`
  );
}
const repoNpmrc = await readFile(repoNpmrcFile, "utf8").catch((error) => {
  if (error?.code === "ENOENT") {
    return "";
  }
  throw error;
});
const memberOriginalTarballSpecs = new Map();
const memberSourceProdDependencies = new Map();
for (const [dependencyName, packageDir] of workspaceDependencyPackages) {
  memberOriginalTarballSpecs.set(
    dependencyName,
    await packWorkspaceDependency(dependencyName, packageDir)
  );
  const memberManifest = JSON.parse(
    await readFile(path.join(packageDir, "package.json"), "utf8")
  );
  memberSourceProdDependencies.set(
    dependencyName,
    memberManifest.dependencies ?? {}
  );
}
const workspaceTarballSpecs = new Map();
for (const [
  dependencyName,
  originalTarballSpec,
] of memberOriginalTarballSpecs) {
  const stagedTarballPath = await stageWorkspaceMemberTarball(
    dependencyName,
    originalTarballSpec.slice("file:".length),
    memberSourceProdDependencies.get(dependencyName),
    memberOriginalTarballSpecs
  );
  workspaceTarballSpecs.set(dependencyName, `file:${stagedTarballPath}`);
}
const stageDependencyEntries = [];
const excludedWorkspaceDependencies = [];
for (const [dependencyName, dependency] of Object.entries(
  installedDependencies
)) {
  if (
    isBundledWorkspaceDependency(
      packageJson,
      dependencyName,
      packedWorkspacePackageNames
    )
  ) {
    excludedWorkspaceDependencies.push(dependencyName);
    continue;
  }
  stageDependencyEntries.push([
    dependencyName,
    resolveStageDependencySpec(
      packageJson,
      dependencyName,
      dependency,
      workspaceTarballSpecs
    ),
  ]);
}
if (excludedWorkspaceDependencies.length > 0) {
  process.stdout.write(
    `Excluding bundler-inlined workspace dependencies (main-process or renderer-bundled) from the packaged closure: ${excludedWorkspaceDependencies.join(", ")}\n`
  );
}
const stagePackageJson = {
  name: packageJson.name,
  version: packageJson.version,
  description: packageJson.description,
  author: packageJson.author,
  private: packageJson.private,
  type: packageJson.type,
  main: packageJson.main,
  dependencies: Object.fromEntries(stageDependencyEntries),
};
const stageRootPackageJson = {
  name: packageJson.name,
  version: packageJson.version,
  description: packageJson.description,
  author: packageJson.author,
  private: packageJson.private,
  type: packageJson.type,
  main: "app/dist/main/index.js",
};
assertNoUnresolvedWorkspaceSpecs(stagePackageJson);

await writeFile(
  path.join(stageAppDir, "package.json"),
  `${JSON.stringify(stagePackageJson, null, 2)}\n`
);
await writeFile(
  stageRootPackageJsonFile,
  `${JSON.stringify(stageRootPackageJson, null, 2)}\n`
);
await writeFile(
  stageNpmrcFile,
  [repoNpmrc.trimEnd(), ""].filter(Boolean).join("\n")
);
await writeFile(stageWorkspaceYamlFile, STAGE_WORKSPACE_YAML);

const resolveResult = spawnSync(
  "pnpm",
  [
    "install",
    "--prod",
    "--lockfile-only",
    "--ignore-scripts",
    "--prefer-offline",
    "--no-frozen-lockfile",
  ],
  { cwd: stageAppDir, stdio: "inherit" }
);
if (resolveResult.error) {
  throw resolveResult.error;
}
if (resolveResult.status !== 0) {
  process.exit(resolveResult.status ?? 1);
}
const preparedRuntimePatches = await prepareStagedRuntimePatches(
  repoRoot,
  stageAppDir
);

const installResult = spawnSync(
  "pnpm",
  ["install", "--prod", "--prefer-offline", "--no-frozen-lockfile"],
  {
    cwd: stageAppDir,
    stdio: "inherit",
  }
);

if (installResult.error) {
  throw installResult.error;
}

if (installResult.status !== 0) {
  process.exit(installResult.status ?? 1);
}
await verifyStagedRuntimePatches(stageAppDir, preparedRuntimePatches);

await stat(buildOutputDir).catch(() => {
  throw new Error(
    "apps/desktop/dist is missing. Run `pnpm build` before staging the packaging app."
  );
});

await cp(buildOutputDir, stageBuildOutputDir, { recursive: true });
