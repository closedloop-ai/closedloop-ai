import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  INDEX_KEY_MAX_BYTES,
  projectIndexKey,
} from "@/lib/index-key-projection";
import {
  projectTranscriptIdentity,
  TRANSCRIPT_FILE_KEY_MAX_BYTES,
} from "./transcript-index-keys";
import { resolveTranscriptObjectKey } from "./transcript-plan";

const S3_OBJECT_KEY_MAX_BYTES = 1024;

function overLimitValue(seed: string): string {
  let digest = seed;
  let out = "";
  while (out.length < 4096) {
    digest = createHash("sha256").update(digest).digest("hex");
    out += digest;
  }
  return out.slice(0, 4096);
}

const ORG = "11111111-1111-4111-8111-111111111111";
const COMPUTE_TARGET = "22222222-2222-4222-8222-222222222222";

function keyForWorstShape(): string {
  const projected = projectTranscriptIdentity({
    computeTargetId: COMPUTE_TARGET,
    externalSessionId: overLimitValue("iss-8125-sid"),
    fileKey: `subagent:${overLimitValue("iss-8125-file")}`,
  });
  return resolveTranscriptObjectKey({
    organizationId: ORG,
    computeTargetId: projected.computeTargetId,
    externalSessionId: projected.externalSessionId,
    fileKey: projected.fileKey,
  });
}

describe("ISS-8125 — transcript identity fits the S3 object-key limit", () => {
  it("keeps the derived object key inside S3's 1024-byte limit for the worst key shape", () => {
    expect(Buffer.byteLength(keyForWorstShape(), "utf8")).toBeLessThanOrEqual(
      S3_OBJECT_KEY_MAX_BYTES
    );
  });

  it("stores externalSessionId under the SAME key SessionDetail holds", () => {
    const sessionId = overLimitValue("iss-8125-sid");
    const projected = projectTranscriptIdentity({
      computeTargetId: COMPUTE_TARGET,
      externalSessionId: sessionId,
      fileKey: "main",
    });
    expect(projected.externalSessionId).toBe(
      projectIndexKey(sessionId, INDEX_KEY_MAX_BYTES).value
    );
  });

  it("spends the S3 headroom on fileKey, which nothing joins on", () => {
    expect(TRANSCRIPT_FILE_KEY_MAX_BYTES).toBeLessThan(INDEX_KEY_MAX_BYTES);
  });

  it("still projects both identity columns within their budgets", () => {
    const projected = projectTranscriptIdentity({
      computeTargetId: COMPUTE_TARGET,
      externalSessionId: overLimitValue("iss-8125-sid"),
      fileKey: `subagent:${overLimitValue("iss-8125-file")}`,
    });
    expect(projected.projectedCount).toBe(2);
    expect(
      Buffer.byteLength(projected.externalSessionId, "utf8")
    ).toBeLessThanOrEqual(INDEX_KEY_MAX_BYTES);
    expect(Buffer.byteLength(projected.fileKey, "utf8")).toBeLessThanOrEqual(
      TRANSCRIPT_FILE_KEY_MAX_BYTES
    );
    expect(projected.fileKey.startsWith("subagent:")).toBe(true);
  });

  it("keeps distinct over-long identities on distinct keys", () => {
    const a = projectTranscriptIdentity({
      computeTargetId: COMPUTE_TARGET,
      externalSessionId: overLimitValue("seed-a"),
      fileKey: "main",
    });
    const b = projectTranscriptIdentity({
      computeTargetId: COMPUTE_TARGET,
      externalSessionId: overLimitValue("seed-b"),
      fileKey: "main",
    });
    expect(a.externalSessionId).not.toBe(b.externalSessionId);
  });
});
