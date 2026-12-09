import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { computeDefinitionHash } from "@repo/api/src/definition-fingerprint";
import {
  AGENT_COMPONENT_INVOCATION_DEFINITION_CONTENT_MAX_BYTES,
  AGENT_COMPONENT_INVOCATION_SYNC_MAX_GENERATION_PARTS,
  AGENT_COMPONENT_INVOCATION_SYNC_MAX_PART_BYTES,
  AGENT_COMPONENT_INVOCATION_SYNC_MAX_PART_ITEMS,
  AGENT_COMPONENT_INVOCATION_SYNC_MEASUREMENT_PROTOCOL_VERSION,
  AGENT_COMPONENT_INVOCATION_SYNC_PROTOCOL_VERSION,
  AgentComponentInvocationAnchorKind,
  AgentComponentInvocationAttributionStatus,
  type AgentComponentInvocationCompleteGeneration,
  AgentComponentInvocationEvidenceClass,
  AgentComponentInvocationKind,
  AgentComponentInvocationRelationship,
  type AgentComponentInvocationSyncItem,
  type AgentComponentInvocationSyncPart,
  AgentComponentInvocationUsageMeasurement,
  agentComponentInvocationGenerationHashPreimage,
  agentComponentInvocationSyncPartHashPreimage,
} from "@repo/api/src/types/agent-component-invocation";
import { agentComponentInvocationSyncBatchSchema } from "@repo/api/src/types/agent-component-invocation-schema";
import { NUL_CHARACTER } from "@repo/api/src/types/postgres-text";
import {
  SYNTHETIC_GITHUB_TOKEN,
  SYNTHETIC_GOOGLE_TOKEN,
} from "@repo/lib/security/synthetic-secrets.test-helpers";
import { describe, it } from "vitest";
import {
  AgentComponentInvocationSyncPayloadContractError,
  AgentComponentInvocationSyncPayloadLimitError,
  computeAgentComponentInvocationGenerationId,
  prepareAgentComponentInvocationSyncParts,
} from "../src/main/agent-sync/agent-component-invocation-sync-payload.js";

const DUPLICATE_INVOCATION_ID_RE = /duplicate invocation id/;
const GENERATION_ID_MISMATCH_RE = /generation id does not match/;

describe("agent component invocation sync payload", () => {
  it("canonically orders items and hashes every immutable part", () => {
    const generation = completeGeneration([
      invocation("second", 2),
      invocation("first", 1),
    ]);

    const parts = prepareAgentComponentInvocationSyncParts(generation);

    assert.equal(parts.length, 1);
    assert.deepEqual(
      parts[0].items.map((item) => item.externalInvocationId),
      ["first", "second"]
    );
    const { partHash: _partHash, ...withoutHash } = parts[0];
    assert.equal(
      parts[0].partHash,
      createHash("sha256")
        .update(agentComponentInvocationSyncPartHashPreimage(withoutHash))
        .digest("hex")
    );
  });

  it("omits oversized definition content without dropping exact attribution", () => {
    const item = {
      ...invocation("large", 0),
      kind: AgentComponentInvocationKind.Skill,
      status: AgentComponentInvocationAttributionStatus.Matched,
      evidenceClass: AgentComponentInvocationEvidenceClass.TranscriptSnapshot,
      definitionHash: "a".repeat(64),
      normalizerContractVersion: 1,
      definitionContent: "x".repeat(
        AGENT_COMPONENT_INVOCATION_DEFINITION_CONTENT_MAX_BYTES + 1
      ),
    };
    const parts = prepareAgentComponentInvocationSyncParts(
      completeGeneration([item])
    );

    assert.ok(!("definitionContent" in parts[0].items[0]));
    assert.equal(parts[0].items[0].definitionHash, "a".repeat(64));
    assert.equal(
      parts[0].items[0].status,
      AgentComponentInvocationAttributionStatus.Matched
    );
  });

  it("creates an explicit one-part empty generation", () => {
    const parts = prepareAgentComponentInvocationSyncParts(
      completeGeneration([])
    );

    assert.equal(parts.length, 1);
    assert.equal(parts[0].partIndex, 0);
    assert.equal(parts[0].partCount, 1);
    assert.deepEqual(parts[0].items, []);
  });

  it("canonicalizes equivalent ISO timestamp spellings before hashing", () => {
    const item = {
      ...invocation("offset-date", 0),
      kind: AgentComponentInvocationKind.Skill,
      invokedAt: "2026-07-22T11:00:00-05:00",
      sourceModifiedAt: "2026-07-22T12:00:00-04:00",
      capturedAt: "2026-07-22T16:00:00Z",
    };

    const parts = prepareAgentComponentInvocationSyncParts(
      completeGeneration([item])
    );

    assert.equal(parts[0].items[0].invokedAt, "2026-07-22T16:00:00.000Z");
    assert.equal(
      parts[0].items[0].sourceModifiedAt,
      "2026-07-22T16:00:00.000Z"
    );
    assert.equal(parts[0].items[0].capturedAt, "2026-07-22T16:00:00.000Z");
  });

  it("splits item-count overflow without changing canonical order", () => {
    const items = Array.from({ length: 501 }, (_, index) =>
      invocation(`invocation-${String(index).padStart(3, "0")}`, index)
    );
    const parts = prepareAgentComponentInvocationSyncParts(
      completeGeneration(items)
    );

    assert.equal(parts.length, 2);
    assert.equal(parts[0].items.length, 500);
    assert.equal(parts[1].items.length, 1);
    assert.ok(parts.every((part) => part.partCount === 2));
  });

  it("splits by serialized bytes at boundaries identical to full serialization", () => {
    const items = Array.from({ length: 40 }, (_, index) =>
      largeInvocation(index)
    );
    const generation = completeGeneration(items);

    const parts = prepareAgentComponentInvocationSyncParts(generation);

    assert.ok(parts.length > 1, "expected a byte-driven split into >1 part");
    for (const part of parts) {
      assert.ok(
        serializedByteLength(part) <=
          AGENT_COMPONENT_INVOCATION_SYNC_MAX_PART_BYTES,
        "every emitted part must fit the serialized-byte cap"
      );
      assert.ok(
        part.items.length <= AGENT_COMPONENT_INVOCATION_SYNC_MAX_PART_ITEMS
      );
    }
    assert.deepEqual(
      parts.flatMap((part) =>
        part.items.map((item) => item.externalInvocationId)
      ),
      items.map((item) => item.externalInvocationId)
    );
    for (let k = 0; k < parts.length - 1; k += 1) {
      const merged = {
        ...parts[k],
        items: [...parts[k].items, parts[k + 1].items[0]],
      };
      assert.ok(
        serializedByteLength(merged) >
          AGENT_COMPONENT_INVOCATION_SYNC_MAX_PART_BYTES,
        `part ${k} was not packed tight against the byte cap`
      );
    }
  });

  it("produces part sizes matching a fresh full-serialization reference pack", () => {
    const items = Array.from({ length: 40 }, (_, index) =>
      largeInvocation(index)
    );
    const generation = completeGeneration(items);

    const parts = prepareAgentComponentInvocationSyncParts(generation);
    const canonicalItems = parts.flatMap((part) => part.items);

    const expected = referencePartitionSizes(generation, canonicalItems);
    assert.deepEqual(
      parts.map((part) => part.items.length),
      expected
    );
  });

  it("classifies deterministic wire partition limits for local dead-letter handling", () => {
    const items = Array.from({ length: 501 }, (_, index) =>
      invocation(`limited-invocation-${String(index).padStart(3, "0")}`, index)
    );
    const generation = completeGeneration(items);

    assert.throws(
      () =>
        prepareAgentComponentInvocationSyncParts(generation, {
          maxGenerationParts: 1,
        }),
      AgentComponentInvocationSyncPayloadLimitError
    );
  });

  it("rejects duplicate invocation identities and mismatched generation ids", () => {
    assert.throws(
      () => completeGeneration([invocation("same", 0), invocation("same", 1)]),
      DUPLICATE_INVOCATION_ID_RE
    );

    const generation = completeGeneration([invocation("one", 0)]);
    assert.throws(
      () =>
        prepareAgentComponentInvocationSyncParts({
          ...generation,
          externalGenerationId: "f".repeat(64),
        }),
      GENERATION_ID_MISMATCH_RE
    );
  });
});

describe("ISS-4965: definition content is secret-redacted at egress", () => {
  it("ships redacted content fingerprinted as the redacted bytes", () => {
    const raw = `# Deploy\nexport TOKEN=${SYNTHETIC_GITHUB_TOKEN}\n`;
    const redacted = "# Deploy\nexport TOKEN=[REDACTED:ghp]\n";
    const parts = prepareAgentComponentInvocationSyncParts(
      completeGeneration([definitionInvocation(raw)])
    );

    const [shipped] = parts[0].items;
    assert.equal(shipped.definitionContent, redacted);
    assert.equal(
      shipped.definitionHash,
      computeDefinitionHash({
        body: redacted,
        kind: AgentComponentInvocationKind.Skill,
      }).definitionHash
    );
    assert.ok(!JSON.stringify(parts).includes(SYNTHETIC_GITHUB_TOKEN));
  });

  it("leaves clean content and its fingerprint untouched, with no marker", () => {
    const clean = "# Deploy\nRun the release script.\n";
    const item = definitionInvocation(clean);
    const parts = prepareAgentComponentInvocationSyncParts(
      completeGeneration([item])
    );

    const [shipped] = parts[0].items;
    assert.equal(shipped.definitionContent, clean);
    assert.equal(shipped.definitionHash, item.definitionHash);
    assert.ok(!JSON.stringify(parts).includes("[REDACTED:"));
  });

  it("applies the content cap to the redacted bytes, not the raw ones", () => {
    const tail = ` ${SYNTHETIC_GOOGLE_TOKEN}`;
    const raw = `${"x".repeat(
      AGENT_COMPONENT_INVOCATION_DEFINITION_CONTENT_MAX_BYTES - tail.length
    )}${tail}`;
    assert.equal(
      new TextEncoder().encode(raw).byteLength,
      AGENT_COMPONENT_INVOCATION_DEFINITION_CONTENT_MAX_BYTES
    );

    const parts = prepareAgentComponentInvocationSyncParts(
      completeGeneration([definitionInvocation(raw)])
    );

    const [shipped] = parts[0].items;
    assert.ok(!("definitionContent" in shipped));
    assert.equal(
      shipped.definitionHash,
      computeDefinitionHash({
        body: raw.replace(
          SYNTHETIC_GOOGLE_TOKEN,
          "[REDACTED:google_oauth_token]"
        ),
        kind: AgentComponentInvocationKind.Skill,
      }).definitionHash
    );
  });
});

function invocation(
  externalInvocationId: string,
  sequence: number
): AgentComponentInvocationSyncItem {
  return {
    externalInvocationId,
    sourceSessionId: "session-1",
    kind: AgentComponentInvocationKind.Tool,
    componentKey: "Read",
    relationship: AgentComponentInvocationRelationship.Direct,
    invokedAt: "2026-07-22T16:00:00.000Z",
    sequence,
    anchor: {
      kind: AgentComponentInvocationAnchorKind.Event,
      eventId: `event-${externalInvocationId}`,
    },
    status: AgentComponentInvocationAttributionStatus.Unresolved,
    evidenceClass: AgentComponentInvocationEvidenceClass.None,
  };
}

function completeGeneration(
  items: AgentComponentInvocationSyncItem[]
): AgentComponentInvocationCompleteGeneration {
  const externalSessionId = "session-1";
  return {
    externalSessionId,
    externalGenerationId: computeAgentComponentInvocationGenerationId(
      externalSessionId,
      items
    ),
    sourceUpdatedAt: "2026-07-22T16:00:00.000Z",
    dataRevision: 35,
    sourceSequence: 1,
    items,
  };
}

function largeInvocation(index: number): AgentComponentInvocationSyncItem {
  return {
    ...invocation(`large-${String(index).padStart(3, "0")}`, index),
    kind: AgentComponentInvocationKind.Skill,
    status: AgentComponentInvocationAttributionStatus.Matched,
    evidenceClass: AgentComponentInvocationEvidenceClass.TranscriptSnapshot,
    definitionHash: "a".repeat(64),
    normalizerContractVersion: 1,
    definitionContent: "x".repeat(
      AGENT_COMPONENT_INVOCATION_DEFINITION_CONTENT_MAX_BYTES
    ),
  };
}

function serializedByteLength(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).byteLength;
}

function referencePartitionSizes(
  generation: AgentComponentInvocationCompleteGeneration,
  items: AgentComponentInvocationSyncItem[]
): number[] {
  const sizes: number[] = [];
  let current: AgentComponentInvocationSyncItem[] = [];
  for (const item of items) {
    const candidate = [...current, item];
    if (
      candidate.length <= AGENT_COMPONENT_INVOCATION_SYNC_MAX_PART_ITEMS &&
      referencePartBytes(generation, candidate) <=
        AGENT_COMPONENT_INVOCATION_SYNC_MAX_PART_BYTES
    ) {
      current = candidate;
      continue;
    }
    sizes.push(current.length);
    current = [item];
  }
  sizes.push(current.length);
  return sizes;
}

function referencePartBytes(
  generation: AgentComponentInvocationCompleteGeneration,
  items: AgentComponentInvocationSyncItem[]
): number {
  return serializedByteLength({
    protocolVersion: AGENT_COMPONENT_INVOCATION_SYNC_PROTOCOL_VERSION,
    externalSessionId: generation.externalSessionId,
    externalGenerationId: generation.externalGenerationId,
    sourceUpdatedAt: generation.sourceUpdatedAt,
    dataRevision: generation.dataRevision,
    sourceSequence: generation.sourceSequence,
    partIndex: AGENT_COMPONENT_INVOCATION_SYNC_MAX_GENERATION_PARTS - 1,
    partCount: AGENT_COMPONENT_INVOCATION_SYNC_MAX_GENERATION_PARTS,
    partHash: "0".repeat(64),
    items,
  });
}

describe("invocation sync part protocol version", () => {
  it("declares the telemetry-free version when no item carries telemetry", () => {
    const parts = prepareAgentComponentInvocationSyncParts(
      completeGeneration([invocation("invocation-1", 0)])
    );

    assert.equal(parts.length, 1);
    assert.equal(
      parts[0]?.protocolVersion,
      AGENT_COMPONENT_INVOCATION_SYNC_PROTOCOL_VERSION
    );
  });

  it("declares the measurement version once any item carries a label", () => {
    const parts = prepareAgentComponentInvocationSyncParts(
      completeGeneration([
        invocation("invocation-1", 0),
        {
          ...invocation("invocation-2", 1),
          footprintTokens: 512,
          usageMeasurement: AgentComponentInvocationUsageMeasurement.Measured,
        },
      ])
    );

    assert.equal(
      parts[0]?.protocolVersion,
      AGENT_COMPONENT_INVOCATION_SYNC_MEASUREMENT_PROTOCOL_VERSION
    );
  });

  it("keeps a telemetry-free generation byte-identical to the pre-change wire", () => {
    const [part] = prepareAgentComponentInvocationSyncParts(
      completeGeneration([invocation("invocation-1", 0)])
    );

    assert.equal(JSON.parse(JSON.stringify(part)).protocolVersion, 1);
  });

  it("rejects a part the shared ingest boundary would reject", () => {
    assert.throws(
      () =>
        prepareAgentComponentInvocationSyncParts(
          completeGeneration([
            {
              ...invocation("invocation-1", 0),
              inputTokens: 10,
              usageMeasurement:
                AgentComponentInvocationUsageMeasurement.Measured,
            },
          ])
        ),
      AgentComponentInvocationSyncPayloadContractError
    );
  });
});

describe("invocation sync hash canonicalization", () => {
  it("hashes the bytes the API verifies when an item field carries padding", () => {
    const [part] = prepareAgentComponentInvocationSyncParts(
      completeGeneration([paddedInvocation("padded-item", 0)])
    );

    const verified = hashesTheApiVerifies(part);

    assert.equal(verified.partHash, part.partHash);
    assert.equal(verified.generationId, part.externalGenerationId);
  });

  it("hashes the bytes the API verifies when the session id carries padding", () => {
    const [part] = prepareAgentComponentInvocationSyncParts(
      paddedSessionGeneration()
    );

    const verified = hashesTheApiVerifies(part);

    assert.equal(verified.partHash, part.partHash);
    assert.equal(verified.generationId, part.externalGenerationId);
  });

  it("canonicalizes padding away instead of hashing it", () => {
    const [padded] = prepareAgentComponentInvocationSyncParts(
      completeGeneration([paddedInvocation("padded-item", 0)])
    );
    const [trimmed] = prepareAgentComponentInvocationSyncParts(
      completeGeneration([
        {
          ...paddedInvocation("padded-item", 0),
          componentKey: "copilot_tool",
          rawName: "copilot_tool",
        },
      ])
    );

    assert.equal(padded.partHash, trimmed.partHash);
    assert.equal(padded.externalGenerationId, trimmed.externalGenerationId);
  });

  it("still hashes genuinely different content differently", () => {
    const [padded] = prepareAgentComponentInvocationSyncParts(
      completeGeneration([paddedInvocation("padded-item", 0)])
    );
    const [other] = prepareAgentComponentInvocationSyncParts(
      completeGeneration([
        { ...paddedInvocation("padded-item", 0), componentKey: "  Write  " },
      ])
    );

    assert.notEqual(padded.partHash, other.partHash);
    assert.notEqual(padded.externalGenerationId, other.externalGenerationId);
  });

  it("hashes the bytes the API verifies when oversized content is omitted", () => {
    const [part] = prepareAgentComponentInvocationSyncParts(
      completeGeneration([omittedContentInvocation()])
    );

    const verified = hashesTheApiVerifies(part);

    assert.ok(!("definitionContent" in part.items[0]));
    assert.equal(verified.partHash, part.partHash);
    assert.equal(verified.generationId, part.externalGenerationId);
  });

  it("reports the failing field for a value canonicalization cannot rescue", () => {
    assert.throws(
      () =>
        prepareAgentComponentInvocationSyncParts(
          completeGeneration([
            { ...invocation("blank-key", 0), componentKey: "   " },
          ])
        ),
      (error: unknown) =>
        error instanceof AgentComponentInvocationSyncPayloadContractError &&
        error.message.includes("componentKey")
    );
  });

  it("ISS-9174: rejects a NUL the cloud write would refuse, naming the field", () => {
    assert.throws(
      () =>
        prepareAgentComponentInvocationSyncParts(
          completeGeneration([
            { ...invocation("nul-name", 0), rawName: `Re${NUL_CHARACTER}ad` },
          ])
        ),
      (error: unknown) =>
        error instanceof AgentComponentInvocationSyncPayloadContractError &&
        error.message.includes("rawName")
    );
  });
});

function hashesTheApiVerifies(part: AgentComponentInvocationSyncPart): {
  partHash: string;
  generationId: string;
} {
  const parsed = agentComponentInvocationSyncBatchSchema.parse(
    JSON.parse(
      JSON.stringify({ protocolVersion: part.protocolVersion, parts: [part] })
    )
  );
  const serverPart = parsed.parts[0];
  const { partHash: _partHash, ...withoutHash } = serverPart;

  return {
    partHash: createHash("sha256")
      .update(agentComponentInvocationSyncPartHashPreimage(withoutHash))
      .digest("hex"),
    generationId: createHash("sha256")
      .update(
        agentComponentInvocationGenerationHashPreimage({
          externalSessionId: serverPart.externalSessionId,
          items: serverPart.items,
        })
      )
      .digest("hex"),
  };
}

function paddedInvocation(
  externalInvocationId: string,
  sequence: number
): AgentComponentInvocationSyncItem {
  return {
    ...invocation(externalInvocationId, sequence),
    componentKey: "  copilot_tool  ",
    rawName: "  copilot_tool  ",
    normalizedName: "  copilot_tool  ",
    anchor: {
      kind: AgentComponentInvocationAnchorKind.Event,
      eventId: `  event-${externalInvocationId}  `,
    },
  };
}

function omittedContentInvocation(): AgentComponentInvocationSyncItem {
  return {
    ...paddedInvocation("omitted-content", 0),
    kind: AgentComponentInvocationKind.Skill,
    status: AgentComponentInvocationAttributionStatus.Matched,
    evidenceClass: AgentComponentInvocationEvidenceClass.TranscriptSnapshot,
    definitionHash: "a".repeat(64),
    normalizerContractVersion: 1,
    sourcePath: "  .claude/skills/copilot.md  ",
    definitionContent: "x".repeat(
      AGENT_COMPONENT_INVOCATION_DEFINITION_CONTENT_MAX_BYTES + 1
    ),
  };
}

function paddedSessionGeneration(): AgentComponentInvocationCompleteGeneration {
  const externalSessionId = "  session-1  ";
  const items = [
    { ...invocation("padded-session", 0), sourceSessionId: externalSessionId },
  ];
  return {
    externalSessionId,
    externalGenerationId: computeAgentComponentInvocationGenerationId(
      externalSessionId,
      items
    ),
    sourceUpdatedAt: "2026-07-22T16:00:00.000Z",
    dataRevision: 35,
    sourceSequence: 1,
    items,
  };
}

function definitionInvocation(
  content: string
): AgentComponentInvocationSyncItem {
  return {
    ...invocation("definition", 0),
    kind: AgentComponentInvocationKind.Skill,
    componentKey: "deploy",
    status: AgentComponentInvocationAttributionStatus.Matched,
    evidenceClass: AgentComponentInvocationEvidenceClass.TranscriptSnapshot,
    definitionContent: content,
    ...computeDefinitionHash({
      body: content,
      kind: AgentComponentInvocationKind.Skill,
    }),
  };
}
