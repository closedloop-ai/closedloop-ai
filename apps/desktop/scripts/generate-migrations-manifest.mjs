// @ts-check
import path from "node:path";
import { fileURLToPath } from "node:url";
import { generateMigrationsManifest } from "./generate-migrations-manifest-lib.mjs";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.join(scriptDir, "..");

generateMigrationsManifest({
  appDir,
  migrationsDir: path.join(appDir, "prisma", "migrations"),
  outFile: path.join(
    appDir,
    "src",
    "main",
    "database",
    "migration",
    "migrations-manifest.ts"
  ),
});
