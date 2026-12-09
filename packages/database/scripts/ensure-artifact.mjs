import { spawnSync } from "node:child_process";

export function ensureArtifact({
  isFresh,
  command,
  args,
  cwd,
  missingMessage,
}) {
  if (isFresh()) {
    process.exit(0);
  }
  if (missingMessage) {
    console.log(missingMessage);
  }
  const result = spawnSync(command, args, { cwd, stdio: "inherit" });
  process.exit(result.status ?? 1);
}
