import type { BranchListResponse } from "@repo/api/src/types/branch";
import {
  BRANCH_LIST_MAX_OFFSET,
  BRANCH_LIST_OFFSET_CURSOR_PATTERN,
} from "@repo/api/src/types/branch-list-contract";

type BranchCursorKey = Awaited<ReturnType<typeof importCursorKey>>;

let localCursorKey: Promise<BranchCursorKey> | undefined;

/**
 * Cloud derives a cursor-only key from the application's stable secret, so a
 * cursor signature never uses that secret itself and every instance agrees;
 * Desktop keeps an ephemeral key.
 */
export function branchListCursorKey(secret?: string): Promise<BranchCursorKey> {
  if (secret) {
    return deriveCursorKey(secret);
  }
  localCursorKey ??= importCursorKey(
    globalThis.crypto.getRandomValues(new Uint8Array(32))
  );
  return localCursorKey;
}

/** Resolve the offset and clock once for today's bounded Branches reader (ISS-13709). */
export async function branchListOffsetRead(
  input: Record<string, unknown> & {
    offset?: number;
    offsetCursor?: string;
    limit?: number;
  },
  scope: readonly unknown[],
  key: BranchCursorKey,
  now = new Date()
) {
  const { offset = 0, offsetCursor, ...filters } = input;
  if (
    offsetCursor !== undefined &&
    !BRANCH_LIST_OFFSET_CURSOR_PATTERN.test(offsetCursor)
  ) {
    return null;
  }
  const inputIdentity = JSON.stringify([
    scope,
    Object.entries(filters).sort(([a], [b]) => a.localeCompare(b)),
  ]);
  if (offsetCursor === undefined) {
    return { offset, evaluationNow: now, inputIdentity, key };
  }
  const [, signature, position, instant] = offsetCursor.split(":");
  const cursorOffset = Number(position);
  const clock = Number(instant);
  if (
    !(signature && Number.isSafeInteger(cursorOffset)) ||
    cursorOffset <= 0 ||
    cursorOffset > BRANCH_LIST_MAX_OFFSET ||
    cursorOffset % (input.limit ?? 0) !== 0 ||
    !Number.isSafeInteger(clock) ||
    clock <= 0 ||
    clock > now.getTime() ||
    !(await globalThis.crypto.subtle.verify(
      "HMAC",
      key,
      Uint8Array.from({ length: signature.length / 2 }, (_, index) =>
        Number.parseInt(signature.slice(index * 2, index * 2 + 2), 16)
      ),
      cursorPayload(inputIdentity, cursorOffset, clock)
    ))
  ) {
    return null;
  }
  return {
    offset: cursorOffset,
    evaluationNow: new Date(clock),
    inputIdentity,
    key,
  };
}

/** A repaired last-page offset ends the walk without changing the wire page. */
export async function withBranchListOffsetContinuation(
  response: BranchListResponse,
  read: NonNullable<Awaited<ReturnType<typeof branchListOffsetRead>>>,
  continued: boolean
): Promise<BranchListResponse> {
  const page = response.pageInfo;
  if (!page) {
    return response;
  }
  if (continued && read.offset !== page.offset) {
    return {
      ...response,
      pageInfo: { ...page, continuation: {} },
    };
  }
  const nextOffset = page.offset + page.limit;
  const hasNext =
    response.hasMore === true &&
    response.items.length === page.limit &&
    nextOffset <= BRANCH_LIST_MAX_OFFSET;
  let nextCursor: string | undefined;
  if (hasNext) {
    const clock = Date.parse(page.now);
    const hmac = await globalThis.crypto.subtle.sign(
      "HMAC",
      read.key,
      cursorPayload(read.inputIdentity, nextOffset, clock)
    );
    const signature = Array.from(new Uint8Array(hmac), (byte) =>
      byte.toString(16).padStart(2, "0")
    ).join("");
    nextCursor = `v1:${signature}:${nextOffset}:${clock}`;
  }
  return {
    ...response,
    pageInfo: {
      ...page,
      continuation: nextCursor ? { nextCursor } : {},
    },
  };
}

function cursorPayload(identity: string, offset: number, clock: number) {
  return new TextEncoder().encode(
    JSON.stringify([
      "closedloop.branch-offset-cursor.v1",
      identity,
      offset,
      clock,
    ])
  );
}

function importCursorKey(secret: Uint8Array<ArrayBuffer>) {
  return globalThis.crypto.subtle.importKey(
    "raw",
    secret,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

async function deriveCursorKey(secret: string): Promise<BranchCursorKey> {
  const encoder = new TextEncoder();
  const material = await globalThis.crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    "HKDF",
    false,
    ["deriveKey"]
  );
  return globalThis.crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new Uint8Array(0),
      info: encoder.encode(BRANCH_CURSOR_KEY_INFO),
    },
    material,
    { name: "HMAC", hash: "SHA-256", length: 256 },
    false,
    ["sign", "verify"]
  );
}

const BRANCH_CURSOR_KEY_INFO = "closedloop.branch-offset-cursor.hmac-key.v1";
