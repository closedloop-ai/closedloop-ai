import os from "node:os";
import path from "node:path";

const STAGE_ROOT_NAME = "closedloop-desktop-packaging-stage";
const SAFE_STAGE_ID_PATTERN = /^[A-Za-z0-9_-]+$/;

function getPackagingStageId() {
  const stageId = process.env.GITHUB_RUN_ID ?? "local";
  if (!SAFE_STAGE_ID_PATTERN.test(stageId)) {
    throw new Error(
      `Unsafe packaging stage ID "${stageId}". Expected a single alphanumeric, underscore, or hyphen path segment.`
    );
  }
  return stageId;
}

export function getPackagingStageRoot() {
  return path.join(os.tmpdir(), STAGE_ROOT_NAME, getPackagingStageId());
}

export function getPackagingStageAppDir() {
  return path.join(getPackagingStageRoot(), "app");
}
