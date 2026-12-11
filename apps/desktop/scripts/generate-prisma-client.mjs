// @ts-check
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  GENERATED_CLIENT_OUTPUTS,
  inputFingerprint,
  isGeneratedClientFresh,
} from "./generate-prisma-client-lib.mjs";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.join(scriptDir, "..");
const repoRoot = path.join(appDir, "..", "..");
const generatedDir = path.join(appDir, "src", "main", "database", "generated");
const fingerprintFile = path.join(generatedDir, ".prisma-generate-fingerprint");

const fingerprint = inputFingerprint(
  [
    path.join(appDir, "prisma", "schema.prisma"),
    path.join(appDir, "prisma.config.ts"),
    path.join(appDir, "package.json"),
    path.join(repoRoot, "pnpm-lock.yaml"),
  ],
  repoRoot
);

if (
  isGeneratedClientFresh({
    fingerprintFile,
    generatedDir,
    requiredOutputs: GENERATED_CLIENT_OUTPUTS,
    fingerprintValue: fingerprint,
  })
) {
  process.stdout.write("prisma-generate: unchanged\n");
  process.exit(0);
}

const result = spawnSync("pnpm", ["exec", "prisma", "generate"], {
  cwd: appDir,
  env: process.env,
  stdio: "inherit",
});

if (result.error) {
  throw result.error;
}

if (result.status !== 0) {
  process.exit(result.status ?? 1);
}

mkdirSync(generatedDir, { recursive: true });
writeFileSync(fingerprintFile, `${fingerprint}\n`, "utf8");
