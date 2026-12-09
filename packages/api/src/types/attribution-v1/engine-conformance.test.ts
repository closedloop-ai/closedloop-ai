import { readFile } from "node:fs/promises";
import { it } from "vitest";
import { attributionProducerResultV1 } from "../agent-session-attribution-v1.ts";
import { inspectJson } from "./exact-json.ts";
import { decodeLosslessResult } from "./lossless-result.ts";

declare const attributionEngineArtifactPath: string | undefined;

const artifactPath =
  typeof attributionEngineArtifactPath === "undefined"
    ? undefined
    : attributionEngineArtifactPath;

if (artifactPath === undefined) {
  it.skip("C71 standalone engine conformance — pending engine evidence");
} else {
  it("C71 standalone engine artifact conforms to the v1 producer allowlist", async () => {
    const artifact = decodeLosslessResult(await readFile(artifactPath));
    attributionProducerResultV1.parse({
      manifest: inspectJson(artifact.manifest),
      rows: artifact.ordered.map(({ raw }) => inspectJson(raw)),
    });
  });
}
