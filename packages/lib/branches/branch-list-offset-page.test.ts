import {
  type BranchListResponse,
  BranchViewerScope,
} from "@repo/api/src/types/branch";
import {
  BRANCH_LIST_SERVER_PAGE_SIZE,
  BranchListCapability,
  BranchListPageMode,
} from "@repo/api/src/types/branch-list-contract";
import { describe, expect, it } from "vitest";
import {
  branchListCursorKey,
  branchListOffsetRead,
  withBranchListOffsetContinuation,
} from "./branch-list-offset-page";
import { branchRow } from "./branch-list-page.test-fixtures";

const scope = ["test-organization", "reader"];
const request = {
  pageMode: BranchListPageMode.Server,
  offset: 0,
  limit: BRANCH_LIST_SERVER_PAGE_SIZE,
} as const;
const clock = new Date("2026-11-23T20:00:00Z");
const later = new Date("2026-11-23T21:00:00Z");

function page(offset = 0): BranchListResponse {
  return {
    items: Array.from({ length: request.limit }, (_, index) =>
      branchRow({ id: `branch-${offset + index}` })
    ),
    total: request.limit * 3,
    hasMore: true,
    viewerScope: BranchViewerScope.Organization,
    pageInfo: {
      capability: BranchListCapability.ServerPaginationV1,
      limit: request.limit,
      offset,
      requestedOffset: offset,
      now: clock.toISOString(),
    },
  };
}

describe("Branches offset continuation (ISS-13709)", () => {
  it("returns the next offset and original read clock, even when time advances", async () => {
    const key = await branchListCursorKey();
    const first = await branchListOffsetRead(request, scope, key, clock);
    if (!first) {
      throw new Error("The first page must open a walk");
    }
    const offsetCursor = (
      await withBranchListOffsetContinuation(page(), first, false)
    ).pageInfo?.continuation?.nextCursor;
    expect(offsetCursor).toBeDefined();
    const next = await branchListOffsetRead(
      { ...request, offsetCursor },
      scope,
      key,
      later
    );
    expect(next).toMatchObject({ offset: request.limit, evaluationNow: clock });
    expect(
      await branchListOffsetRead(
        { ...request, search: "different", offsetCursor },
        scope,
        key,
        later
      )
    ).toBeNull();
    expect(
      await branchListOffsetRead(
        { ...request, offsetCursor },
        ["other-organization", "reader"],
        key,
        later
      )
    ).toBeNull();
  });

  it("ends the walk while preserving the repaired numbered page", async () => {
    const key = await branchListCursorKey();
    const first = await branchListOffsetRead(request, scope, key, clock);
    if (!first) {
      throw new Error("The first page must open a walk");
    }
    const offsetCursor = (
      await withBranchListOffsetContinuation(page(), first, false)
    ).pageInfo?.continuation?.nextCursor;
    const next = await branchListOffsetRead(
      { ...request, offsetCursor },
      scope,
      key,
      later
    );
    if (!next) {
      throw new Error("The next page must continue the walk");
    }
    const repairedPage = page();
    await expect(
      withBranchListOffsetContinuation(repairedPage, next, true)
    ).resolves.toEqual({
      ...repairedPage,
      pageInfo: { ...repairedPage.pageInfo, continuation: {} },
    });
    expect(
      await branchListOffsetRead(
        { ...request, offsetCursor: "v1:broken" },
        scope,
        key,
        later
      )
    ).toBeNull();
  });

  it("refuses a changed aligned offset or past clock on a valid cursor", async () => {
    const key = await branchListCursorKey("branch cursor test key");
    const first = await branchListOffsetRead(request, scope, key, clock);
    if (!first) {
      throw new Error("The first page must open a walk");
    }
    const envelope = await withBranchListOffsetContinuation(
      page(),
      first,
      false
    );
    const cursor = envelope.pageInfo?.continuation?.nextCursor;
    if (!cursor) {
      throw new Error("The first page must issue a cursor");
    }
    const [version, signature, offset, readAt] = cursor.split(":");
    const otherReplica = await branchListCursorKey("branch cursor test key");
    await expect(
      branchListOffsetRead(
        { ...request, offsetCursor: cursor },
        scope,
        otherReplica,
        later
      )
    ).resolves.toMatchObject({ offset: request.limit, evaluationNow: clock });
    const tampered = [
      [version, signature, request.limit * 2, readAt],
      [version, signature, offset, later.getTime() - 1000],
    ];
    for (const segments of tampered) {
      await expect(
        branchListOffsetRead(
          { ...request, offsetCursor: segments.join(":") },
          scope,
          otherReplica,
          later
        )
      ).resolves.toBeNull();
    }
  });
});

describe("Branches cursor key derivation (ISS-13709, HKDF ruling)", () => {
  const secret = "sk_test_branch_cursor_secret";

  async function cursorSignedWith(
    key: Awaited<ReturnType<typeof branchListCursorKey>>
  ) {
    const first = await branchListOffsetRead(request, scope, key, clock);
    if (!first) {
      throw new Error("The first page must open a walk");
    }
    const cursor = (
      await withBranchListOffsetContinuation(page(), first, false)
    ).pageInfo?.continuation?.nextCursor;
    if (!cursor) {
      throw new Error("The first page must issue a cursor");
    }
    return cursor;
  }

  function readWith(
    offsetCursor: string,
    key: Awaited<ReturnType<typeof branchListCursorKey>>
  ) {
    return branchListOffsetRead(
      { ...request, offsetCursor },
      scope,
      key,
      later
    );
  }

  it("signs with a key that is not the raw secret", async () => {
    const cursor = await cursorSignedWith(await branchListCursorKey(secret));
    const rawSecretKey = await globalThis.crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign", "verify"]
    );
    await expect(readWith(cursor, rawSecretKey)).resolves.toBeNull();
  });

  it("derives the same key from the same secret and a different one from another", async () => {
    const cursor = await cursorSignedWith(await branchListCursorKey(secret));
    await expect(
      readWith(cursor, await branchListCursorKey(secret))
    ).resolves.toMatchObject({ offset: request.limit, evaluationNow: clock });
    await expect(
      readWith(cursor, await branchListCursorKey(`${secret}_rotated`))
    ).resolves.toBeNull();
  });
});
