const { execSync } = require("node:child_process");

const commitMessage = execSync("git log -1 --pretty=%B").toString().trim();
const commitRef = process.env.VERCEL_GIT_COMMIT_REF ?? "";
const DEPLOY_REFS = new Set(["green", "production"]);
const REVIEW_PREFIXES = ["vibe/", "functional-prototype/"];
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

const commitSubject = commitMessage.split("\n", 1)[0];

if (commitSubject.includes("[skip ci]")) {
  console.log("Skipping build due to [skip ci] in commit message.");
  process.exit(0);
}

console.log("Continuing with build.");
process.exit(1);
