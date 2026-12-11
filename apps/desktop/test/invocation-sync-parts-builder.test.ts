import assert from "node:assert/strict";
import {
  AGENT_COMPONENT_INVOCATION_SYNC_MAX_GENERATION_ITEMS,
  AGENT_COMPONENT_INVOCATION_SYNC_MAX_ITEM_BYTES,
  AgentComponentInvocationAnchorKind,
  AgentComponentInvocationAttributionStatus,
  type AgentComponentInvocationCompleteGeneration,
  AgentComponentInvocationEvidenceClass,
  AgentComponentInvocationKind,
  AgentComponentInvocationRelationship,
  type AgentComponentInvocationSyncItem,
} from "@repo/api/src/types/agent-component-invocation";
import { PG_TIMESTAMP_MIN_MS } from "@repo/api/src/types/pg-timestamp-floor";
import { NUL_CHARACTER } from "@repo/api/src/types/postgres-text";
import { describe, test } from "vitest";
import { AgentComponentInvocationSyncLocalError } from "../src/main/agent-sync/agent-component-invocation-sync-constants.js";
import { computeAgentComponentInvocationGenerationId } from "../src/main/agent-sync/agent-component-invocation-sync-payload.js";
import { buildInvocationSyncParts } from "../src/main/database/invocation-sync-parts-builder.js";

const NOW = "2026-07-22T17:00:00.000Z";
const SESSION_ID = "session-parts-builder";
const DUPLICATE_INVOCATION_ID = /duplicate invocation id/;
const REJECTED_FIELD_PATH = /relationship/;
const REJECTED_RAW_NAME_PATH = /rawName/;
const REJECTED_SOURCE_MODIFIED_AT_PATH = /sourceModifiedAt/;

function syncItem(index: number): AgentComponentInvocationSyncItem {
  return {
    externalInvocationId: `inv_${String(index).padStart(6, "0")}`,
    sourceSessionId: SESSION_ID,
    kind: AgentComponentInvocationKind.Tool,
    componentKey: "Read",
    rawName: "Read",
    normalizedName: "read",
    relationship: AgentComponentInvocationRelationship.Direct,
    invokedAt: NOW,
    sequence: index,
    anchor: {
      kind: AgentComponentInvocationAnchorKind.Timestamp,
      timestamp: NOW,
      ordinal: index,
    },
    providerInvocationId: `toolu_${index}`,
    status: AgentComponentInvocationAttributionStatus.Unresolved,
    evidenceClass: AgentComponentInvocationEvidenceClass.None,
  };
}

const UNREACHED_GENERATION_ID = "0".repeat(64);

function generationWithId(
  items: AgentComponentInvocationSyncItem[],
  externalGenerationId: string
): AgentComponentInvocationCompleteGeneration {
  return {
    externalSessionId: SESSION_ID,
    externalGenerationId,
    sourceUpdatedAt: NOW,
    dataRevision: 7,
    sourceSequence: 0,
    items,
  };
}

function generationOf(
  items: AgentComponentInvocationSyncItem[]
): AgentComponentInvocationCompleteGeneration {
  return generationWithId(
    items,
    computeAgentComponentInvocationGenerationId(SESSION_ID, items)
  );
}

function itemsOfSize(count: number): AgentComponentInvocationSyncItem[] {
  return Array.from({ length: count }, (_, i) => syncItem(i));
}

describe("ISS-5255 invocation sync parts builder", () => {
  test("a generation above the item cap resolves the item-limit dead letter", () => {
    const built = buildInvocationSyncParts(
      generationWithId(
        itemsOfSize(AGENT_COMPONENT_INVOCATION_SYNC_MAX_GENERATION_ITEMS + 1),
        UNREACHED_GENERATION_ID
      )
    );

    assert.deepEqual(built, {
      parts: [],
      localError:
        AgentComponentInvocationSyncLocalError.GenerationItemLimitExceeded,
      localErrorDetail: null,
    });
  });

  test("a generation exactly at the item cap is built, not dead-lettered", () => {
    const built = buildInvocationSyncParts(
      generationOf(
        itemsOfSize(AGENT_COMPONENT_INVOCATION_SYNC_MAX_GENERATION_ITEMS)
      )
    );

    assert.equal(built.localError, null);
    assert.equal(built.localErrorDetail, null);
    assert.ok(built.parts.length > 0);
    assert.equal(
      built.parts.reduce((total, part) => total + part.items.length, 0),
      AGENT_COMPONENT_INVOCATION_SYNC_MAX_GENERATION_ITEMS
    );
  });

  test("an item over the wire byte limit resolves the wire-limit dead letter", () => {
    const oversized = syncItem(0);
    const built = buildInvocationSyncParts(
      generationWithId(
        [
          {
            ...oversized,
            componentKey: "K".repeat(
              AGENT_COMPONENT_INVOCATION_SYNC_MAX_ITEM_BYTES + 1
            ),
          },
        ],
        UNREACHED_GENERATION_ID
      )
    );

    assert.deepEqual(built.parts, []);
    assert.equal(
      built.localError,
      AgentComponentInvocationSyncLocalError.GenerationWireLimitExceeded
    );
    assert.equal(typeof built.localErrorDetail, "string");
    assert.ok((built.localErrorDetail ?? "").length > 0);
  });

  test("an item the shared ingest contract rejects resolves the contract dead letter", () => {
    const invalid = {
      ...syncItem(0),
      relationship:
        "not-a-declared-relationship" as AgentComponentInvocationSyncItem["relationship"],
    };
    const built = buildInvocationSyncParts(generationOf([invalid]));

    assert.deepEqual(built.parts, []);
    assert.equal(
      built.localError,
      AgentComponentInvocationSyncLocalError.WirePayloadContractViolation
    );
    assert.match(built.localErrorDetail ?? "", REJECTED_FIELD_PATH);
  });

  for (const { label, overrides, detailPattern } of [
    {
      label: "a NUL in rawName",
      overrides: { rawName: `Re${NUL_CHARACTER}ad` },
      detailPattern: REJECTED_RAW_NAME_PATH,
    },
    {
      label: "a below-floor sourceModifiedAt",
      overrides: {
        kind: AgentComponentInvocationKind.Skill,
        status: AgentComponentInvocationAttributionStatus.Matched,
        evidenceClass: AgentComponentInvocationEvidenceClass.TranscriptSnapshot,
        definitionHash: "d".repeat(64),
        normalizerContractVersion: 1,
        sourceModifiedAt: new Date(PG_TIMESTAMP_MIN_MS - 1).toISOString(),
      },
      detailPattern: REJECTED_SOURCE_MODIFIED_AT_PATH,
    },
  ]) {
    test(`${label} resolves the contract dead letter naming the field`, () => {
      const built = buildInvocationSyncParts(
        generationOf([{ ...syncItem(0), ...overrides }])
      );

      assert.deepEqual(built.parts, []);
      assert.equal(
        built.localError,
        AgentComponentInvocationSyncLocalError.WirePayloadContractViolation
      );
      assert.match(built.localErrorDetail ?? "", detailPattern);
    });
  }

  test("a post-trim duplicate invocation id resolves the duplicate-id dead letter", () => {
    const padded = {
      ...syncItem(0),
      externalInvocationId: `  ${syncItem(0).externalInvocationId}  `,
    };

    const built = buildInvocationSyncParts(
      generationWithId([syncItem(0), padded], UNREACHED_GENERATION_ID)
    );

    assert.deepEqual(built.parts, []);
    assert.equal(
      built.localError,
      AgentComponentInvocationSyncLocalError.DuplicateInvocationId
    );
    assert.match(built.localErrorDetail ?? "", DUPLICATE_INVOCATION_ID);
  });

  test("a failure that is neither limit, contract, nor duplicate propagates", () => {
    const unsortable = {
      ...syncItem(0),
      get sequence(): number {
        throw new TypeError("sequence is not readable");
      },
    } as unknown as AgentComponentInvocationSyncItem;

    assert.throws(
      () =>
        buildInvocationSyncParts(
          generationWithId([syncItem(1), unsortable], UNREACHED_GENERATION_ID)
        ),
      TypeError
    );
  });
});
