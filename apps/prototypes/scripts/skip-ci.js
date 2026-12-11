const { execFileSync, execSync } = require("node:child_process");

const DEPLOY_TRIGGER_PATHS = [
  "apps/prototypes/",
  "apps/storybook/",
  "apps/desktop/src/",
  "packages/",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "turbo.json",
];

const commitRef = process.env.VERCEL_GIT_COMMIT_REF ?? "";
const VIBE_BRANCH_PREFIX = "vibe/";
const DEPLOY_REFS = new Set(["green", "production"]);
const REVIEW_PREFIXES = [VIBE_BRANCH_PREFIX];

if (
  !(
    DEPLOY_REFS.has(commitRef) ||
    REVIEW_PREFIXES.some((prefix) => commitRef.startsWith(prefix))
  )
) {
  console.log(
    `Skipping build: ${commitRef} is not a deployment or review ref.`
  );
  process.exit(0);
}

const commitMessage = execSync("git log -1 --pretty=%B").toString().trim();

const commitSubject = commitMessage.split("\n", 1)[0];

if (commitSubject.includes("[skip ci]")) {
  console.log("Skipping build due to [skip ci] in commit message.");
  process.exit(0);
}

if (commitRef.startsWith(VIBE_BRANCH_PREFIX)) {
  console.log("Continuing build for a vibe session branch.");
  process.exit(1);
}

const changedFiles = readChangedFiles();

if (changedFiles === null || changedFiles.length === 0) {
  console.log("Continuing build: no usable changed-file range.");
  process.exit(1);
}

const triggering = changedFiles.filter(isDeployTriggerPath);

if (triggering.length === 0) {
  console.log(
    `Skipping build: none of ${changedFiles.length} changed file(s) affect the UX Library or the hosted Storybook.`
  );
  process.exit(0);
}

console.log(`Continuing build: ${triggering[0]} changed.`);
process.exit(1);

function isDeployTriggerPath(file) {
  return DEPLOY_TRIGGER_PATHS.some((trigger) =>
    trigger.endsWith("/") ? file.startsWith(trigger) : file === trigger
  );
}

function readChangedFiles() {
  const base = process.env.VERCEL_GIT_PREVIOUS_SHA;

  if (!base) {
    return null;
  }

  try {
    const output = execFileSync(
      "git",
      ["diff", "--name-only", "--no-renames", base, "HEAD"],
      { stdio: ["ignore", "pipe", "ignore"] }
    ).toString();

    return output
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
  } catch {
    return null;
  }
}
