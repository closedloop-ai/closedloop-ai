import { vibeBranchPrefix } from "@repo/database/scripts/vibe-environment-retention";

const PREVIEW_SCHEMA_SOURCE_REPO_OWNER = "closedloop-ai";
const PREVIEW_SCHEMA_SOURCE_REPO_NAME = "closedloop-ai";

export const PreviewSchemaSourceRepo = {
  owner: PREVIEW_SCHEMA_SOURCE_REPO_OWNER,
  name: PREVIEW_SCHEMA_SOURCE_REPO_NAME,
  fullName: `${PREVIEW_SCHEMA_SOURCE_REPO_OWNER}/${PREVIEW_SCHEMA_SOURCE_REPO_NAME}`,
} as const;

export const PREVIEW_SCHEMA_REQUEST_MAX_BYTES = 2048;

export const VIBE_BRANCH_PREFIX = vibeBranchPrefix;
