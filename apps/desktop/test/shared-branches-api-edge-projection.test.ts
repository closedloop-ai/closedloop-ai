import { encodeBranchId } from "@repo/api/src/types/branch.js";
import { describe, expect, it, vi } from "vitest";
import {
  getSharedBranchDetail,
  getSharedBranchesServerListData,
} from "../src/main/branch/shared-branches-api.js";
import { emptySharedBranchesListResponse } from "../src/shared/shared-branches-contract.js";
import { commit, link, makeSource } from "./shared-branches-test-helpers.js";

const BRANCH_ID = encodeBranchId({
  repoFullName: "acme/web",
  branchName: "feature/x",
});

describe("getSharedBranchDetail edge projection", () => {
  it("sorts an unparseable commit time oldest and maps a null message to empty", async () => {
    const source = makeSource({
      links: [link({ session_id: "s1" })],
      commits: [
        commit({
          sha: "good111",
          committed_at: "2026-06-09T08:00:00.000Z",
          message: null,
        }),
        commit({ sha: "bad2222", committed_at: "not-a-date", message: "B" }),
      ],
    });

    const detail = await getSharedBranchDetail(source, BRANCH_ID);

    expect(detail?.commits).toEqual([
      { sha: "bad2222", committedAt: "not-a-date", message: "B" },
      { sha: "good111", committedAt: "2026-06-09T08:00:00.000Z", message: "" },
    ]);
  });

  it("returns null after the eligibility read when no link row is eligible", async () => {
    const reads: string[] = [];
    const source = makeSource(
      { links: [link({ session_id: "s1", has_local_publication: false })] },
      (query) => reads.push(query)
    );

    await expect(getSharedBranchDetail(source, BRANCH_ID)).resolves.toBeNull();
    expect(reads[0]).toBe("links");
    expect(reads.length).toBeGreaterThan(1);
    expect(reads).not.toContain("prs");
  });

  it("keeps a session primary when any of its link rows is primary", async () => {
    const source = makeSource({
      links: [
        link({ session_id: "s1", is_primary: false }),
        link({ session_id: "s1", is_primary: true }),
        link({ session_id: "s1", is_primary: true }),
        link({ session_id: "s2", is_primary: true }),
        link({ session_id: "s2", is_primary: false }),
        link({ session_id: "s3", is_primary: false }),
      ],
    });

    const detail = await getSharedBranchDetail(source, BRANCH_ID);
    const primaryBySession = Object.fromEntries(
      (detail?.sessions ?? []).map((s) => [s.sessionId, s.isPrimary])
    );

    expect(primaryBySession).toEqual({ s1: true, s2: true, s3: false });
  });
});

describe("getSharedBranchesServerListData guards", () => {
  it("returns the empty list for a missing source without reading the snapshot", async () => {
    const readListSnapshot = vi.fn();

    await expect(
      getSharedBranchesServerListData(null, {}, readListSnapshot)
    ).resolves.toEqual(emptySharedBranchesListResponse());
    expect(readListSnapshot).not.toHaveBeenCalled();
  });

  it("returns the empty list for a cloud-only filter without reading anything", async () => {
    const readListSnapshot = vi.fn();
    const onQuery = vi.fn();

    await expect(
      getSharedBranchesServerListData(
        makeSource({ links: [link({})] }, onQuery),
        { teamId: "team-1" },
        readListSnapshot
      )
    ).resolves.toEqual(emptySharedBranchesListResponse());
    expect(readListSnapshot).not.toHaveBeenCalled();
    expect(onQuery).not.toHaveBeenCalled();
  });
});
