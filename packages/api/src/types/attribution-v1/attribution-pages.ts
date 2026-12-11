import {
  ATTRIBUTION_LIMITS,
  ATTRIBUTION_PROTOCOL_VERSION,
} from "./constants.ts";
import {
  decodeLosslessResult,
  digestPageLayout,
  digestResult,
  type Sha256,
} from "./lossless-result.ts";
import type { AttributionResultV1, AttributionRowV1 } from "./result.ts";
import { type AttributionPageV1, WorkClass } from "./transport.ts";

type PageOptions = {
  senderId: string;
  generation: number;
  maxBytes: number;
  sha256: Sha256;
};
type Range = readonly [number, number];

export async function buildAttributionPages(
  result: AttributionResultV1,
  { senderId, generation, maxBytes, sha256 }: PageOptions
): Promise<AttributionPageV1[]> {
  const decoded = decodeLosslessResult(encode(result));
  const digests = await digestResult(decoded, sha256);
  const byKey = new Map(result.rows.map((row) => [rowKey(row), row]));
  const rows = decoded.ordered.map((row) => {
    const originalAttributionRow = byKey.get(rowKey(row));
    if (!originalAttributionRow) {
      throw new Error("Missing attribution row");
    }
    return originalAttributionRow;
  });
  const { sessionId, extentBytes, inputRevision, stamp } = result.manifest;
  const base = {
    protocolVersion: ATTRIBUTION_PROTOCOL_VERSION,
    workClass: WorkClass.Live,
    senderId,
    generation,
    sessionId,
    extentBytes,
    inputRevision,
    stamp,
    ...digests,
  } as const;
  const budget = Math.min(maxBytes, ATTRIBUTION_LIMITS.maxEncodedBytes);
  const maxIndex = rows.length;
  const shell = {
    ...base,
    pageLayoutId: digests.rowDigest,
    pageIndex: maxIndex,
    pageCount: Math.max(1, maxIndex),
    firstRowOrdinal: maxIndex,
    rows: [],
  };
  const ranges = pageRanges(
    rows,
    budget - encode(shell).byteLength,
    budget - encode({ ...shell, manifest: result.manifest }).byteLength
  );
  const pageLayoutId = await digestPageLayout(ranges, sha256);
  return ranges.map(([firstRowOrdinal, end], pageIndex) => ({
    ...base,
    pageLayoutId,
    pageIndex,
    pageCount: ranges.length,
    firstRowOrdinal,
    rows: rows.slice(firstRowOrdinal, end),
    ...(pageIndex === 0 && { manifest: result.manifest }),
  }));
}

function pageRanges(
  rows: readonly AttributionRowV1[],
  perPage: number,
  firstPage: number
): Range[] {
  const ranges: Range[] = [];
  let start = 0;
  let size = 0;
  let limit = firstPage;
  if (firstPage < 0) {
    throw new RangeError("Attribution manifest exceeds page budget");
  }
  for (const [index, row] of rows.entries()) {
    const bytes = encode(row).byteLength;
    if (size + bytes + Number(index > start) > limit) {
      if (index === start || bytes > perPage) {
        throw new RangeError("Attribution row exceeds page budget");
      }
      ranges.push([start, index]);
      start = index;
      limit = perPage;
      size = 0;
    }
    size += bytes + Number(index > start);
  }
  ranges.push([start, rows.length]);
  return ranges;
}

function rowKey(row: { collection: string; ordinal: number }): string {
  return JSON.stringify([row.collection, row.ordinal]);
}

function encode(value: unknown): Uint8Array<ArrayBuffer> {
  return encoder.encode(JSON.stringify(value));
}

const encoder = new TextEncoder();
