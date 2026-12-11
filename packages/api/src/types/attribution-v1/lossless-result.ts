import { z } from "zod";
import { REQUIRED_COLLECTIONS } from "./constants.ts";
import {
  compareUtf8,
  type ExactJson,
  inspectJson,
  jsonFrame,
  parseExactJson,
} from "./exact-json.ts";
import { attributionCount, attributionId, digest } from "./primitives.ts";
import { projectAttributionRow } from "./reader-projection.ts";
import { resultIdentity } from "./result.ts";

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const manifestInspection = z.looseObject({
  ...resultIdentity,
  collections: z.array(attributionId),
  stamp: z.looseObject(resultIdentity.stamp.shape),
});
export const rowInspection = z.looseObject({
  collection: attributionId,
  ordinal: attributionCount,
  payload: z.unknown(),
});
const resultInspection = z.strictObject({
  manifest: z.unknown(),
  rows: z.array(z.unknown()),
});

export function decodeLosslessResult(bytes: Uint8Array) {
  const root = objectFields(parseExactJson(bytes));
  resultInspection.parse(inspectJson(root));
  const manifest = objectFields(root.entries.get("manifest"));
  const rows = root.entries.get("rows");
  if (rows === null || typeof rows !== "object" || rows.kind !== "array") {
    throw new SyntaxError("Expected result rows");
  }
  return assembleLosslessResult(manifest, rows.items);
}

export function assembleLosslessResult(
  manifest: ExactJson,
  rows: readonly ExactJson[]
) {
  const identity = manifestInspection.parse(inspectJson(manifest));
  const collections = new Set(identity.collections);
  if (
    collections.size !== identity.collections.length ||
    REQUIRED_COLLECTIONS.some((name) => !collections.has(name))
  ) {
    throw new SyntaxError("Invalid result collection inventory");
  }

  const canonicalResultRows = rows
    .map((raw) => ({ raw, ...rowInspection.parse(inspectJson(raw)) }))
    .sort(
      (a, b) => compareUtf8(a.collection, b.collection) || a.ordinal - b.ordinal
    );
  const nextOrdinal = new Map<string, number>();
  for (const row of canonicalResultRows) {
    if (
      !collections.has(row.collection) ||
      row.ordinal !== (nextOrdinal.get(row.collection) ?? 0)
    ) {
      throw new SyntaxError("Missing, repeated or undeclared result row");
    }
    nextOrdinal.set(row.collection, row.ordinal + 1);
  }
  return {
    manifest: objectFields(manifest),
    identity,
    ordered: canonicalResultRows,
  };
}

export type Sha256 = (bytes: Uint8Array<ArrayBuffer>) => Promise<Uint8Array>;
export async function digestResult(
  result: ReturnType<typeof assembleLosslessResult>,
  sha256: Sha256
) {
  const stamp = objectFields(result.manifest.entries.get("stamp"));
  const rowHash = await sha256(
    concat([
      encoder.encode("attribution.rows.v1"),
      jsonFrame(
        rowDigestManifest(result.manifest, result.identity.collections)
      ),
      ...result.ordered.map(({ raw }) => jsonFrame(raw)),
    ])
  );
  return {
    rowDigest: toHex(rowHash),
    resultDigest: await digestStampedRows(stamp, toHex(rowHash), sha256),
  };
}

export function rowDigestManifest(
  manifest: ExactJson,
  collections: readonly string[]
): ExactJson {
  const entries = new Map(objectFields(manifest).entries);
  entries.set("collections", {
    kind: "array",
    items: [...collections].sort(compareUtf8),
  });
  for (const excluded of ["stamp", "rowDigest", "resultDigest"]) {
    entries.delete(excluded);
  }
  return { kind: "object", entries };
}

export async function digestStampedRows(
  stamp: ExactJson,
  rowDigest: string,
  sha256: Sha256
): Promise<string> {
  return toHex(
    await sha256(
      concat([
        encoder.encode("attribution.result.v1"),
        jsonFrame(stamp),
        fromHex(rowDigest),
      ])
    )
  );
}

export async function digestPageLayout(
  ranges: readonly (readonly [number, number])[],
  sha256: Sha256
): Promise<string> {
  return toHex(
    await sha256(
      jsonFrame(parseExactJson(encoder.encode(JSON.stringify(ranges))))
    )
  );
}

export function projectLosslessRows(
  result: ReturnType<typeof assembleLosslessResult>
) {
  return result.ordered.map(({ raw }) => ({
    raw,
    decoded: projectAttributionRow(inspectJson(raw)),
  }));
}

export function canonicalResultFrame(value: ExactJson): string {
  return decoder.decode(jsonFrame(value).subarray(8));
}

function objectFields(
  value: ExactJson | undefined
): Extract<ExactJson, { kind: "object" }> {
  if (value === null || typeof value !== "object" || value.kind !== "object") {
    throw new SyntaxError("Expected JSON object");
  }
  return value;
}

function concat(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const joined = new Uint8Array(
    parts.reduce((sum, part) => sum + part.byteLength, 0)
  );
  let offset = 0;
  for (const part of parts) {
    joined.set(part, offset);
    offset += part.byteLength;
  }
  return joined;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    ""
  );
}

function fromHex(value: string): Uint8Array {
  const hash = digest.parse(value);
  return Uint8Array.from({ length: 32 }, (_, index) =>
    Number.parseInt(hash.slice(index * 2, index * 2 + 2), 16)
  );
}
