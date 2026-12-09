import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppCoreStoryProviders } from "../../../shared/storybook/decorators";
import { useBranchesPageData } from "../../hooks/use-branches";
import type {
  BranchesChange,
  BranchesDataSource,
} from "../branches-data-source";
import {
  BranchesLiveBridge,
  INVALIDATION_THROTTLE_MS,
} from "../branches-live-bridge";
import { BranchesDataSourceProvider } from "../provider";
import { makeBranchRow } from "./branch-row-test-fixture";

let hiddenValue = false;
let originalHiddenDescriptor: PropertyDescriptor | undefined;

beforeEach(() => {
  vi.useFakeTimers();
  hiddenValue = false;
  originalHiddenDescriptor = Object.getOwnPropertyDescriptor(
    document,
    "hidden"
  );
  Object.defineProperty(document, "hidden", {
    configurable: true,
    get: () => hiddenValue,
  });
});

afterEach(() => {
  vi.useRealTimers();
  if (originalHiddenDescriptor) {
    Object.defineProperty(document, "hidden", originalHiddenDescriptor);
  } else {
    // biome-ignore lint/performance/noDelete: restore jsdom's prototype getter
    delete (document as { hidden?: boolean }).hidden;
  }
});

const STALE_BRANCH_NAME = "pre-sync-branch";
const FRESH_BRANCH_NAME = "post-sync-branch";

type ObservedQuery = {
  status: string;
  branchNames: readonly string[];
};

function branchRow(name: string) {
  return makeBranchRow(name);
}

function listFakeSource(options: { failAfterFirst?: boolean } = {}) {
  let cb: ((change: BranchesChange) => void) | null = null;
  let calls = 0;
  const source: BranchesDataSource = {
    scope: "local",
    list: () => {
      calls += 1;
      if (options.failAfterFirst && calls > 1) {
        return Promise.reject(new Error("branch list refetch failed"));
      }
      const name = calls === 1 ? STALE_BRANCH_NAME : FRESH_BRANCH_NAME;
      return Promise.resolve({
        items: [branchRow(name)],
        total: 1,
        viewerScope: "self" as const,
      });
    },
    detail: () => Promise.reject(new Error("unused")),
    comments: () => Promise.reject(new Error("unused")),
    trace: () => Promise.reject(new Error("unused")),
    usage: () => Promise.reject(new Error("unused")),
    analytics: () => Promise.reject(new Error("unused")),
    subscribe: (onChange: (change: BranchesChange) => void) => {
      cb = onChange;
      return () => {
        cb = null;
      };
    },
  };
  return {
    source,
    emit: (change: BranchesChange = {}) => cb?.(change),
    listCalls: () => calls,
  };
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function renderListBridge(source: BranchesDataSource) {
  const observed: ObservedQuery = { status: "idle", branchNames: [] };

  function ListProbe() {
    const query = useBranchesPageData({ owner: "alice" }, { retry: false });
    observed.status = queryStatus(query);
    observed.branchNames = (query.data?.list.items ?? []).map(
      (item) => item.branchName
    );
    return null;
  }

  render(
    <AppCoreStoryProviders>
      <BranchesDataSourceProvider
        dataSource={source}
        queryPolicy={{ staleTime: Number.POSITIVE_INFINITY }}
      >
        <BranchesLiveBridge />
        <ListProbe />
      </BranchesDataSourceProvider>
    </AppCoreStoryProviders>
  );

  return observed;
}

describe("BranchesLiveBridge standalone list convergence", () => {
  it("replaces stale rows with post-sync rows after a change event", async () => {
    const fake = listFakeSource();
    const observed = renderListBridge(fake.source);

    await advance(INVALIDATION_THROTTLE_MS);
    expect(observed.branchNames).toEqual([STALE_BRANCH_NAME]);
    expect(observed.status).toBe("success");

    fake.emit({ branchId: "repo%2Fowner::main" });
    await advance(INVALIDATION_THROTTLE_MS);

    expect(observed.branchNames).toEqual([FRESH_BRANCH_NAME]);
    expect(observed.status).toBe("success");
  });

  it("converges on a broad change with no entity id", async () => {
    const fake = listFakeSource();
    const observed = renderListBridge(fake.source);

    await advance(INVALIDATION_THROTTLE_MS);
    expect(observed.branchNames).toEqual([STALE_BRANCH_NAME]);

    fake.emit({});
    await advance(INVALIDATION_THROTTLE_MS);

    expect(observed.branchNames).toEqual([FRESH_BRANCH_NAME]);
  });

  it("does not refetch the list without a change event", async () => {
    const fake = listFakeSource();
    const observed = renderListBridge(fake.source);

    await advance(INVALIDATION_THROTTLE_MS * 4);

    expect(fake.listCalls()).toBe(1);
    expect(observed.branchNames).toEqual([STALE_BRANCH_NAME]);
  });

  it("surfaces a failed post-sync refetch as an error, never as a settled empty list", async () => {
    const fake = listFakeSource({ failAfterFirst: true });
    const observed = renderListBridge(fake.source);

    await advance(INVALIDATION_THROTTLE_MS);
    expect(observed.branchNames).toEqual([STALE_BRANCH_NAME]);

    fake.emit({});
    await advance(INVALIDATION_THROTTLE_MS);

    expect(fake.listCalls()).toBeGreaterThan(1);
    expect(observed.status).toBe("error");
    expect(observed.status).not.toBe("success");
    expect(observed.branchNames).toEqual([STALE_BRANCH_NAME]);
  });
});

function queryStatus(query: { isError: boolean; isSuccess: boolean }) {
  if (query.isError) {
    return "error";
  }
  if (query.isSuccess) {
    return "success";
  }
  return "pending";
}
