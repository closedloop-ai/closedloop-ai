import fs from "node:fs";
import path from "node:path";
import {
  E2E_FEATURE_FLAG_ASSIGNMENT_FILE,
  e2eFeatureFlagAssignmentSeedSchema,
} from "../../../src/shared/e2e-feature-flag-assignment-contract.js";

export function mergeE2eFeatureFlagAssignment(
  userDataDir: string,
  flags: Record<string, boolean>
): void {
  const seedPath = path.join(userDataDir, E2E_FEATURE_FLAG_ASSIGNMENT_FILE);
  fs.writeFileSync(
    seedPath,
    JSON.stringify(
      { flags: { ...readSeededFlags(seedPath), ...flags } },
      null,
      2
    ),
    "utf8"
  );
}

function readSeededFlags(seedPath: string): Record<string, boolean> {
  const parsed = e2eFeatureFlagAssignmentSeedSchema.safeParse(
    readSeedPayload(seedPath)
  );
  return parsed.success ? parsed.data.flags : {};
}

function readSeedPayload(seedPath: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(seedPath, "utf8"));
  } catch {
    return null;
  }
}

export function clearE2eFeatureFlagAssignment(userDataDir: string): void {
  fs.rmSync(path.join(userDataDir, E2E_FEATURE_FLAG_ASSIGNMENT_FILE), {
    force: true,
  });
}
