import { z } from "zod";
import { ATTRIBUTION_LIMITS, ErrorCode } from "./constants.ts";
import { type ExactJson, inspectJson, parseExactJson } from "./exact-json.ts";
import {
  assembleLosslessResult,
  digestPageLayout,
  digestResult,
  rowInspection,
  type Sha256,
} from "./lossless-result.ts";
import {
  attributionCount,
  attributionId,
  positiveCount,
  protocolVersion,
} from "./primitives.ts";
import { resultIdentity } from "./result.ts";
import {
  isPageSequenceValid,
  offerIdentity,
  stageKey,
  WorkClass,
} from "./transport.ts";

const manifestFields = z.looseObject({
  ...resultIdentity,
  stamp: z.looseObject(resultIdentity.stamp.shape),
  collections: z.array(attributionId),
});
const pageFields = {
  protocolVersion,
  ...offerIdentity.shape,
  pageIndex: attributionCount,
  pageCount: positiveCount,
  firstRowOrdinal: attributionCount,
  manifest: manifestFields.optional(),
  rows: z.array(rowInspection),
};

const pageEnvelope = z.discriminatedUnion("workClass", [
  z.strictObject({ ...pageFields, workClass: z.literal(WorkClass.Live) }),
  z.strictObject({
    ...pageFields,
    workClass: z.literal(WorkClass.History),
    grantId: attributionId,
  }),
]);
export const attributionPageEnvelopeV1 =
  pageEnvelope.refine(isPageSequenceValid);

export class AttributionPageError extends Error {
  readonly code: (typeof ErrorCode)[keyof typeof ErrorCode];
  constructor(code: (typeof ErrorCode)[keyof typeof ErrorCode]) {
    super(code);
    this.code = code;
  }
}

export function decodeAttributionPage(
  bytes: Uint8Array,
  maxPlainBytes: number = ATTRIBUTION_LIMITS.maxPlainBytes
) {
  if (
    bytes.byteLength > Math.min(maxPlainBytes, ATTRIBUTION_LIMITS.maxPlainBytes)
  ) {
    throw new AttributionPageError(ErrorCode.PageTooLarge);
  }
  try {
    const decodedPage = parseExactJson(bytes);
    const parsed = inspectJson(decodedPage);
    const version = z
      .object({ protocolVersion: attributionCount })
      .safeParse(parsed);
    if (
      version.success &&
      !protocolVersion.safeParse(version.data.protocolVersion).success
    ) {
      throw new AttributionPageError(ErrorCode.UnsupportedProtocol);
    }
    const envelope = attributionPageEnvelopeV1.parse(parsed);
    const rows = exactField(decodedPage, "rows");
    if (rows === null || typeof rows !== "object" || rows.kind !== "array") {
      throw new AttributionPageError(ErrorCode.InvalidPage);
    }
    return {
      envelope,
      rows: rows.items,
      manifest: exactField(decodedPage, "manifest"),
      raw: decodedPage,
    };
  } catch (error) {
    if (error instanceof AttributionPageError) {
      throw error;
    }
    throw new AttributionPageError(ErrorCode.InvalidPage);
  }
}
export type DecodedAttributionPage = ReturnType<typeof decodeAttributionPage>;

export async function verifyCompleteStage(
  pages: readonly DecodedAttributionPage[],
  sha256: Sha256
) {
  const pagesByIndex = [...pages].sort(
    (a, b) => a.envelope.pageIndex - b.envelope.pageIndex
  );
  const first = pagesByIndex[0];
  if (
    !first ||
    first.manifest === undefined ||
    first.envelope.pageCount !== pagesByIndex.length
  ) {
    throw new AttributionPageError(ErrorCode.InvalidPage);
  }
  const expectedStage = stageKey("", first.envelope);
  const ranges: [number, number][] = [];
  const rows: ExactJson[] = [];
  for (const [index, page] of pagesByIndex.entries()) {
    if (!pageMatchesStage(page, index, rows.length, first, expectedStage)) {
      throw new AttributionPageError(ErrorCode.InvalidPage);
    }
    ranges.push([rows.length, rows.length + page.rows.length]);
    rows.push(...page.rows);
  }
  const assembledResult = assembleLosslessResult(first.manifest, rows);
  if (assembledResult.ordered.some((row, index) => row.raw !== rows[index])) {
    throw new AttributionPageError(ErrorCode.InvalidPage);
  }
  const hashes = await digestResult(assembledResult, sha256);
  if (
    hashes.rowDigest !== first.envelope.rowDigest ||
    hashes.resultDigest !== first.envelope.resultDigest ||
    (await digestPageLayout(ranges, sha256)) !== first.envelope.pageLayoutId
  ) {
    throw new AttributionPageError(ErrorCode.DigestMismatch);
  }
  return assembledResult;
}

function pageMatchesStage(
  page: DecodedAttributionPage,
  index: number,
  firstRowOrdinal: number,
  first: DecodedAttributionPage,
  expectedStage: string
): boolean {
  const a = page.envelope;
  const firstEnvelope = first.envelope;
  return (
    a.pageIndex === index &&
    a.firstRowOrdinal === firstRowOrdinal &&
    a.pageCount === firstEnvelope.pageCount &&
    stageKey("", a) === expectedStage &&
    a.workClass === firstEnvelope.workClass &&
    (a.workClass !== WorkClass.History ||
      (firstEnvelope.workClass === WorkClass.History &&
        a.grantId === firstEnvelope.grantId))
  );
}

function exactField(value: ExactJson, field: string): ExactJson | undefined {
  return value !== null && typeof value === "object" && value.kind === "object"
    ? value.entries.get(field)
    : undefined;
}
