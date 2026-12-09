import { existsSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ensureArtifact } from "./ensure-artifact.mjs";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const dbRoot = resolve(scriptDir, "..");
const generatedClient = join(dbRoot, "generated", "client.ts");
const schemaPath = join(dbRoot, "prisma", "schema.prisma");

function isClientFresh() {
  if (!existsSync(generatedClient)) {
    return false;
  }
  if (!existsSync(schemaPath)) {
    return true;
  }
  return statSync(generatedClient).mtimeMs >= statSync(schemaPath).mtimeMs;
}

ensureArtifact({
  isFresh: isClientFresh,
  command: "pnpm",
  args: ["run", "db:generate"],
  cwd: dbRoot,
  missingMessage:
    "Generating Prisma client (generated/ missing or stale vs schema).",
});
