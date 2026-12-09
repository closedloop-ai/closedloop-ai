import {
  type BranchListResponse,
  BranchViewerScope,
} from "@repo/api/src/types/branch";
import { BRANCH_LIST_COMPLETE_COHORT_PAGE_SIZE } from "@repo/api/src/types/branch-list-work-budget";
import { describe, expect, it } from "vitest";
import { ApiError } from "../../../shared/api/api-error";
import { createHttpBranchesDataSource } from "../branches-data-source";
import type { CompleteBranchListWork } from "../complete-branch-list-read";
import { makeBranchRow } from "./branch-row-test-fixture";

const PRODUCER_SNAPSHOT = "producer-snapshot-token";
const LIST_SNAPSHOT_PARAM = "listSnapshot";
const TOTAL = BRANCH_LIST_COMPLETE_COHORT_PAGE_SIZE * 2 + 1;

describe("HTTP Branches complete list snapshot (ISS-10386)", () => {
  it.each([true, false])(
    "echoes the first page's snapshot on every continuation (canonicalListQuery=%s)",
    async (canonicalListQuery) => {
      const paths: string[] = [];
      const api = {
        get<T>(path: string): Promise<T> {
          paths.push(path);
          return Promise.resolve({
            ...makePage(getParam(path, "offset"), TOTAL),
            listSnapshot: PRODUCER_SNAPSHOT,
          } as T);
        },
      };

      const result = await createHttpBranchesDataSource(api, {
        canonicalListQuery,
      }).list({ repo: "acme/web" });

      expect(result.items).toHaveLength(TOTAL);
      expect(paths).toHaveLength(3);
      const snapshotsByOffset = new Map(
        paths.map((path) => [
          getParam(path, "offset"),
          new URL(path, "https://closedloop.test").searchParams.get(
            LIST_SNAPSHOT_PARAM
          ),
        ])
      );
      expect(snapshotsByOffset.get(0)).toBeNull();
      expect(snapshotsByOffset.get(BRANCH_LIST_COMPLETE_COHORT_PAGE_SIZE)).toBe(
        PRODUCER_SNAPSHOT
      );
      expect(
        snapshotsByOffset.get(BRANCH_LIST_COMPLETE_COHORT_PAGE_SIZE * 2)
      ).toBe(PRODUCER_SNAPSHOT);
    }
  );

  it("re-reads a continuation without the snapshot when an older replica refuses it", async () => {
    const paths: string[] = [];
    const api = {
      get<T>(path: string): Promise<T> {
        paths.push(path);
        if (path.includes(LIST_SNAPSHOT_PARAM)) {
          return Promise.reject(new ApiError("Unrecognized key", 400));
        }
        return Promise.resolve({
          ...makePage(getParam(path, "offset"), TOTAL),
          listSnapshot: PRODUCER_SNAPSHOT,
        } as T);
      },
    };

    const observedWork: CompleteBranchListWork[] = [];
    const result = await createHttpBranchesDataSource(api, {
      observeBranchListWork: (work) => observedWork.push(work),
    }).list({});

    expect(result.items).toHaveLength(TOTAL);
    expect(paths).toHaveLength(5);
    expect(observedWork.map((work) => work.requestCount)).toEqual([
      paths.length,
    ]);
    expect(
      paths.filter((path) => !path.includes(LIST_SNAPSHOT_PARAM))
    ).toHaveLength(3);
  });

  it("sends no snapshot to an older producer that mints none", async () => {
    const paths: string[] = [];
    const api = {
      get<T>(path: string): Promise<T> {
        paths.push(path);
        return Promise.resolve(makePage(getParam(path, "offset"), TOTAL) as T);
      },
    };

    const result = await createHttpBranchesDataSource(api).list({});

    expect(result.items).toHaveLength(TOTAL);
    expect(paths).toHaveLength(3);
    expect(paths.some((path) => path.includes(LIST_SNAPSHOT_PARAM))).toBe(
      false
    );
  });
});

function getParam(path: string, name: string): number {
  return Number(
    new URL(path, "https://closedloop.test").searchParams.get(name)
  );
}

function makePage(offset: number, total: number): BranchListResponse {
  return {
    items: Array.from(
      {
        length: Math.min(
          BRANCH_LIST_COMPLETE_COHORT_PAGE_SIZE,
          Math.max(0, total - offset)
        ),
      },
      (_, index) => makeBranchRow(`branch-${offset + index}`)
    ),
    total,
    viewerScope: BranchViewerScope.Organization,
    hasMore: offset + BRANCH_LIST_COMPLETE_COHORT_PAGE_SIZE < total,
  };
}
