import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  parseSeedCoverageDirectory,
  type SeedCoverage,
} from "@repo/api/src/seed-coverage";

export const WEB_SEED_COVERAGE_DIR_LABEL =
  "packages/database/prisma/seeds/coverage";

export const WEB_SEED_COVERAGE_DIR = fileURLToPath(
  new URL("../../prisma/seeds/coverage/", import.meta.url)
);

export function loadWebSeedCoverage(
  coverageDir: string = WEB_SEED_COVERAGE_DIR
): SeedCoverage {
  return parseSeedCoverageDirectory(readdirSync(coverageDir), (fileName) =>
    readFileSync(path.join(coverageDir, fileName), "utf8")
  );
}
