import assert from "node:assert/strict";
import {
  SYNCED_COMPONENT_CONTENT_MAX_CHARS,
  SYNCED_COMPONENT_CONTENT_MAX_SERIALIZED_BYTES,
  serializedJsonUtf8ByteSize,
} from "@repo/api/src/types/synced-component-content";
import { test } from "vitest";
import {
  COMPONENTS_CHUNK_BYTE_BUDGET,
  chunkComponentsByByteSize,
} from "../src/main/dashboard/desktop-components-client.js";
import { clampSyncedComponentContent } from "../src/main/database/component-sync-source.js";

const encoder = new TextEncoder();
const byteLength = (s: string) => encoder.encode(s).byteLength;

function realSerializedBytes(s: string): number {
  return byteLength(JSON.stringify(s)) - 2;
}

function componentWith(externalId: string, content: string) {
  return {
    externalId,
    componentKind: "agent",
    componentKey: null,
    harness: null,
    name: "A component",
    version: null,
    description: null,
    sourceUrl: null,
    installPath: "/agents/x.md",
    packId: null,
    scope: null,
    projectPath: null,
    metadata: null,
    content,
    contentHash: "hash",
    resolvedState: "resolved" as const,
    firstSeenAt: null,
    lastSeenAt: null,
    uninstalledAt: null,
  };
}

test("serializedJsonUtf8ByteSize matches JSON.stringify, incl. lone surrogates (6 bytes, not 3)", () => {
  const lone = "\uD800";
  assert.equal(byteLength(lone), 3, "TextEncoder undercounts a lone surrogate");
  assert.equal(
    serializedJsonUtf8ByteSize(lone),
    6,
    "serialized size counts the lone surrogate as its 6-byte \\uXXXX escape"
  );

  for (const sample of [
    "",
    "plain ascii",
    '"quotes" \\back\\ \n\t control',
    "café — 日本語 — 😀🎉",
    "𐀀lead\uDFFFtail",
    String.fromCharCode(0).repeat(1000),
  ]) {
    assert.equal(
      serializedJsonUtf8ByteSize(sample),
      realSerializedBytes(sample),
      `serialized size mismatch for ${JSON.stringify(sample.slice(0, 24))}`
    );
  }
});

test("FEA-3692 regression: a 512 KiB NUL body (98 KiB raw → ~590 KiB serialized) clamps to fit and is NOT dead-lettered", () => {
  const nulBody = String.fromCharCode(0).repeat(512 * 1024);

  const rawClampSerialized = realSerializedBytes(
    String.fromCharCode(0).repeat(98_304)
  );
  assert.ok(
    rawClampSerialized > COMPONENTS_CHUNK_BYTE_BUDGET,
    `precondition: raw-byte-clamped NUL body serializes to ${rawClampSerialized}B, over the ${COMPONENTS_CHUNK_BYTE_BUDGET}B chunk budget`
  );

  const clamped = clampSyncedComponentContent(nulBody);

  assert.ok(
    serializedJsonUtf8ByteSize(clamped) <=
      SYNCED_COMPONENT_CONTENT_MAX_SERIALIZED_BYTES,
    `clamped serialized ${serializedJsonUtf8ByteSize(clamped)}B exceeds serialized budget ${SYNCED_COMPONENT_CONTENT_MAX_SERIALIZED_BYTES}B`
  );

  const { chunks, oversized } = chunkComponentsByByteSize([
    componentWith("nul-agent", clamped),
  ]);
  assert.equal(
    oversized.length,
    0,
    "the NUL component fits a sub-cap request → not dropped"
  );
  assert.deepEqual(
    chunks.flat().map((c) => c.externalId),
    ["nul-agent"],
    "existence row is carried in a real chunk"
  );
});

test("clamp bounds every escape class (control / quote / multibyte / lone-surrogate) under the chunk budget", () => {
  const cases: Record<string, string> = {
    controls: String.fromCharCode(1).repeat(512 * 1024),
    quotes: '"'.repeat(512 * 1024),
    multibyte: "日".repeat(512 * 1024),
    astral: "😀".repeat(256 * 1024),
    loneSurrogates: "\uD800".repeat(512 * 1024),
  };

  for (const [label, body] of Object.entries(cases)) {
    const clamped = clampSyncedComponentContent(body);

    assert.ok(
      serializedJsonUtf8ByteSize(clamped) <=
        SYNCED_COMPONENT_CONTENT_MAX_SERIALIZED_BYTES,
      `[${label}] clamped serialized ${serializedJsonUtf8ByteSize(clamped)}B exceeds budget`
    );
    assert.ok(
      clamped.length <= SYNCED_COMPONENT_CONTENT_MAX_CHARS,
      `[${label}] clamped content exceeds char cap`
    );

    const { oversized } = chunkComponentsByByteSize([
      componentWith(`c-${label}`, clamped),
    ]);
    assert.equal(
      oversized.length,
      0,
      `[${label}] escape-heavy component is not dead-lettered`
    );
  }
});

test("clamp truncates on a codepoint boundary (no split surrogate pair / replacement char)", () => {
  const fillCount = Math.floor(
    (SYNCED_COMPONENT_CONTENT_MAX_SERIALIZED_BYTES - 2) / 3
  );
  const fill = "日".repeat(fillCount);
  const clamped = clampSyncedComponentContent(`${fill}😀`);

  assert.ok(
    serializedJsonUtf8ByteSize(clamped) <=
      SYNCED_COMPONENT_CONTENT_MAX_SERIALIZED_BYTES
  );
  assert.ok(
    !clamped.includes("�"),
    "no replacement char from a split multibyte codepoint"
  );
  const lastCp = clamped.codePointAt(clamped.length - 1) ?? 0;
  assert.ok(
    !(lastCp >= 0xd8_00 && lastCp <= 0xdf_ff),
    "no dangling lone surrogate at the truncation boundary"
  );
});

test("clamp passes small content through unchanged (no re-encode round-trip)", () => {
  const small = '# Agent\n\nA short definition body with "quotes" and 日本語.';
  assert.equal(clampSyncedComponentContent(small), small);
});

test("clamp leaves an escape-heavy body exactly at the serialized budget unchanged", () => {
  const exact = '"'.repeat(SYNCED_COMPONENT_CONTENT_MAX_SERIALIZED_BYTES / 2);
  assert.equal(
    serializedJsonUtf8ByteSize(exact),
    SYNCED_COMPONENT_CONTENT_MAX_SERIALIZED_BYTES
  );
  assert.equal(clampSyncedComponentContent(exact), exact);
});

test("clamp handles a multi-MB body (bounded scan, codepoint-safe outcome)", () => {
  const massive = "z".repeat(8 * 1024 * 1024);
  const clamped = clampSyncedComponentContent(massive);
  assert.ok(
    serializedJsonUtf8ByteSize(clamped) <=
      SYNCED_COMPONENT_CONTENT_MAX_SERIALIZED_BYTES
  );
  assert.equal(clamped.length, SYNCED_COMPONENT_CONTENT_MAX_SERIALIZED_BYTES);
});
