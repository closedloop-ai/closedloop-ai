import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { startVitest } from "vitest/node";

const [, , artifactPath, ...unexpected] = process.argv;
if (unexpected.length > 0) {
  throw new Error("Expected a single path to a v1 engine result JSON file.");
}

await startVitest(
  ["src/types/attribution-v1/engine-conformance.test.ts"],
  { root: fileURLToPath(new URL("../", import.meta.url)), run: true },
  {
    define: {
      attributionEngineArtifactPath:
        artifactPath === undefined
          ? "undefined"
          : JSON.stringify(resolve(artifactPath)),
    },
  }
);
