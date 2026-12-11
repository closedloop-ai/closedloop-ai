import {
  BranchCommentsBudget,
  BranchCommentsState,
  type BranchPrCommentsResponse,
} from "./branch.ts";

const ENCODER = new TextEncoder();

const MAX_UTF8_BYTES_PER_CODE_UNIT = 3;

const HIGH_SURROGATE_MIN = 55_296;
const HIGH_SURROGATE_MAX = 56_319;
const LOW_SURROGATE_MIN = 56_320;
const LOW_SURROGATE_MAX = 57_343;
const UTF8_TWO_BYTE_FLOOR = 128;
const UTF8_THREE_BYTE_FLOOR = 2048;

export function trimBranchPrCommentBody(body: string): {
  body: string;
  truncated: boolean;
} {
  if (
    body.length * MAX_UTF8_BYTES_PER_CODE_UNIT <=
    BranchCommentsBudget.MaxBodyBytes
  ) {
    return { body, truncated: false };
  }
  const cut = utf8PrefixCodeUnitCount(body, BranchCommentsBudget.MaxBodyBytes);
  if (cut === body.length) {
    return { body, truncated: false };
  }
  return { body: body.slice(0, cut), truncated: true };
}

export function fitBranchPrCommentsResponseBudget(
  response: BranchPrCommentsResponse
): BranchPrCommentsResponse {
  const next = { ...response, comments: [...response.comments] };
  while (
    next.comments.length > 0 &&
    byteLength(JSON.stringify(next)) > BranchCommentsBudget.MaxResponseBytes
  ) {
    next.comments.pop();
    next.budget.responseTruncated = true;
    next.budget.omittedComments += 1;
  }
  if (next.budget.responseTruncated) {
    next.state = BranchCommentsState.OverLimitTruncated;
  }
  return next;
}

function byteLength(value: string): number {
  return ENCODER.encode(value).byteLength;
}

function isHighSurrogate(code: number): boolean {
  return code >= HIGH_SURROGATE_MIN && code <= HIGH_SURROGATE_MAX;
}

function isLowSurrogate(code: number): boolean {
  return code >= LOW_SURROGATE_MIN && code <= LOW_SURROGATE_MAX;
}

function utf8ByteCostOfCodeUnit(code: number, previous: number): number {
  if (isLowSurrogate(code) && isHighSurrogate(previous)) {
    return 1;
  }
  if (code < UTF8_TWO_BYTE_FLOOR) {
    return 1;
  }
  if (code < UTF8_THREE_BYTE_FLOOR) {
    return 2;
  }
  return MAX_UTF8_BYTES_PER_CODE_UNIT;
}

function utf8PrefixCodeUnitCount(value: string, maxBytes: number): number {
  let bytes = 0;
  let cut = 0;
  for (let index = 0; index < value.length; index++) {
    const previous = index > 0 ? value.charCodeAt(index - 1) : 0;
    const cost = utf8ByteCostOfCodeUnit(value.charCodeAt(index), previous);
    if (bytes + cost > maxBytes) {
      break;
    }
    bytes += cost;
    cut = index + 1;
  }
  return cut;
}
