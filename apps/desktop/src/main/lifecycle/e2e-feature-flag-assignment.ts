import fs from "node:fs";
import path from "node:path";
import type { DesktopFeatureFlagAssignment } from "@repo/api/src/types/desktop-feature-flags";
import {
  E2E_FEATURE_FLAG_ASSIGNMENT_ARG,
  E2E_FEATURE_FLAG_ASSIGNMENT_FILE,
  e2eFeatureFlagAssignmentSeedSchema,
} from "../../shared/e2e-feature-flag-assignment-contract.js";

export const E2E_FEATURE_FLAG_ASSIGNMENT_SUBJECT = "e2e-harness";

/**
 * This launch's harness-seeded assignment, or `null` when there is none.
 *
 * `null` is every failure and every ordinary launch: packaged build, missing
 * argument, missing file, unreadable file, malformed JSON, a non-boolean
 * verdict. The renderer treats `null` as "no seed" and falls through to the real
 * assignment path, so a broken seed degrades to the production behavior rather
 * than to an open gate.
 *
 * @param readSeedFile - injected only so the guards above can be driven without
 *   a temp profile; production passes nothing.
 */
export function readE2eFeatureFlagAssignment(
  argv: readonly string[],
  options: {
    isPackaged: boolean;
    userDataPath: string;
    readSeedFile?: (filePath: string) => string | null;
  }
): DesktopFeatureFlagAssignment | null {
  if (options.isPackaged) {
    return null;
  }
  if (!argv.includes(E2E_FEATURE_FLAG_ASSIGNMENT_ARG)) {
    return null;
  }
  const raw = (options.readSeedFile ?? readSeedFileOrNull)(
    path.join(options.userDataPath, E2E_FEATURE_FLAG_ASSIGNMENT_FILE)
  );
  if (raw === null) {
    return null;
  }
  const flags = parseSeededFlags(raw);
  if (flags === null) {
    return null;
  }
  return {
    userId: E2E_FEATURE_FLAG_ASSIGNMENT_SUBJECT,
    resolved: true,
    flags,
  };
}

function readSeedFileOrNull(filePath: string): string | null {
  try {
    return fs.readFileSync(filePath, "utf8");
  } catch {
    return null;
  }
}

function parseSeededFlags(raw: string): Record<string, boolean> | null {
  let payload: unknown;
  try {
    payload = JSON.parse(raw);
  } catch {
    return null;
  }
  const parsed = e2eFeatureFlagAssignmentSeedSchema.safeParse(payload);
  return parsed.success ? parsed.data.flags : null;
}
