import {
  ActivityFeedActorKind,
  ActivityFeedItemSource,
  type ArtifactActivityFeedResult,
} from "@repo/api/src/types/artifact-activity-feed";
import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import { Priority } from "@repo/api/src/types/common";
import { IssueStatus } from "@repo/api/src/types/document";
import {
  artifactActivityFeedKeys,
  useArtifactActivityFeed,
} from "@repo/app/documents/hooks/use-artifact-activity-feed";
import {
  useCreateDocumentVersion,
  useUpdateDocument,
} from "@repo/app/documents/hooks/use-documents";
import {
  createTestQueryClient,
  createWrapperWithClient,
} from "@repo/app/shared/test-utils";
import type { InfiniteData, QueryClient } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ISSUE_ID = "issue-1";
const NEW_EVENT_ID = "event-new";
const CACHED_PAGES = 20;
const MAX_ACTIVITY_REQUESTS_PER_EDIT = 1;
const CURSOR_PREFIX = "cursor-";

const METADATA_EDITS = [
  {
    field: "Status",
    body: {
      status: IssueStatus.InProgress,
      surface: ArtifactStatusEditSurface.Detail,
    },
  },
  {
    field: "Owner",
    body: {
      assigneeId: "user-2",
      surface: ArtifactStatusEditSurface.Detail,
    },
  },
  {
    field: "Priority",
    body: {
      priority: Priority.High,
      surface: ArtifactStatusEditSurface.Detail,
    },
  },
  {
    field: "Due date",
    body: {
      dueDate: new Date("2026-12-01T00:00:00.000Z"),
      surface: ArtifactStatusEditSurface.Detail,
    },
  },
  {
    field: "Title",
    body: { title: "Edited" },
  },
];
const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
}));

vi.mock("@repo/app/shared/api/use-api-client", () => ({
  useApiClient: () => ({
    get: mocks.get,
    post: mocks.post,
    put: mocks.put,
  }),
}));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.put.mockResolvedValue({ id: ISSUE_ID, slug: "ISS-1" });
  mocks.post.mockResolvedValue({ id: ISSUE_ID, slug: "ISS-1" });
  mocks.get.mockResolvedValue(page("event-new", "2026-11-02T10:00:00.000Z"));
});

describe("useUpdateDocument activity refresh", () => {
  it.each(METADATA_EDITS)(
    `a $field edit reads one newest page and keeps ${CACHED_PAGES} cached pages reachable`,
    async ({ body }) => {
      mocks.get.mockImplementation(activityPageForUrl);
      const queryClient = createTestQueryClient();
      const queryKey = seedLongFeed(queryClient);
      const { result } = renderHook(
        () => ({
          update: useUpdateDocument(),
          feed: useArtifactActivityFeed(ISSUE_ID),
        }),
        {
          wrapper: createWrapperWithClient(queryClient),
        }
      );

      await act(() =>
        result.current.update.mutateAsync({ id: ISSUE_ID, ...body })
      );
      expect(mocks.put).toHaveBeenCalledWith(
        `/documents/${ISSUE_ID}`,
        expect.objectContaining(body)
      );
      await waitFor(() => {
        const cached =
          queryClient.getQueryData<
            InfiniteData<ArtifactActivityFeedResult, string | null>
          >(queryKey);
        expect(cached?.pages[0]?.items[0]?.id).toBe(NEW_EVENT_ID);
        expect(queryClient.isFetching({ queryKey })).toBe(0);
      });

      expect(activityRequests()).toEqual([
        `/documents/${ISSUE_ID}/activity?limit=50`,
      ]);
      expect(queryClient.getQueryState(queryKey)?.isInvalidated).toBe(false);
      const cached =
        queryClient.getQueryData<
          InfiniteData<ArtifactActivityFeedResult, string | null>
        >(queryKey);
      expect(cached?.pages).toHaveLength(CACHED_PAGES);
      expect(cached?.pages[0]?.items.map((item) => item.id)).toEqual([
        NEW_EVENT_ID,
        "event-0",
      ]);
      expect(cached?.pages.at(-1)?.items[0]?.id).toBe(
        `event-${CACHED_PAGES - 1}`
      );

      await waitFor(() =>
        expect(result.current.feed.data?.[0]?.id).toBe(NEW_EVENT_ID)
      );
      expect(result.current.feed.hasNextPage).toBe(true);
      mocks.get.mockClear();
      await act(() => result.current.feed.fetchNextPage());
      expect(activityRequests()).toEqual([
        `/documents/${ISSUE_ID}/activity?limit=50&cursor=cursor-${CACHED_PAGES - 1}`,
      ]);
      expect(
        queryClient.getQueryData<
          InfiniteData<ArtifactActivityFeedResult, string | null>
        >(queryKey)?.pages
      ).toHaveLength(CACHED_PAGES + 1);
      await waitFor(() =>
        expect(result.current.feed.data?.at(-1)?.id).toBe(
          `event-${CACHED_PAGES}`
        )
      );
    }
  );

  it("keeps cached activity when the newest-page read fails after a successful edit", async () => {
    const queryClient = createTestQueryClient();
    const oldPage = page("event-old", "2026-11-01T10:00:00.000Z");
    queryClient.setQueryData(artifactActivityFeedKeys.detail(ISSUE_ID), {
      pages: [oldPage],
      pageParams: [null],
    });
    mocks.get.mockRejectedValue(new Error("activity unavailable"));
    const { result } = renderHook(
      () => ({
        update: useUpdateDocument(),
        feed: useArtifactActivityFeed(ISSUE_ID),
      }),
      {
        wrapper: createWrapperWithClient(queryClient),
      }
    );

    await act(() =>
      result.current.update.mutateAsync({ id: ISSUE_ID, title: "Edited" })
    );
    await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(
        queryClient.getQueryState(artifactActivityFeedKeys.detail(ISSUE_ID))
          ?.isInvalidated
      ).toBe(true)
    );
    expect(
      queryClient.getQueryData<
        InfiniteData<ArtifactActivityFeedResult, string | null>
      >(artifactActivityFeedKeys.detail(ISSUE_ID))?.pages[0]?.items[0]?.id
    ).toBe("event-old");
  });
});

describe("useCreateDocumentVersion activity refresh", () => {
  it(`a published version reads one newest page and keeps ${CACHED_PAGES} cached pages`, async () => {
    mocks.get.mockImplementation(activityPageForUrl);
    const queryClient = createTestQueryClient();
    const queryKey = seedLongFeed(queryClient);
    const { result } = renderHook(
      () => ({
        publish: useCreateDocumentVersion(ISSUE_ID),
        feed: useArtifactActivityFeed(ISSUE_ID),
      }),
      {
        wrapper: createWrapperWithClient(queryClient),
      }
    );

    await act(() => result.current.publish.mutateAsync({ content: "v2" }));
    await waitFor(() => {
      const cached =
        queryClient.getQueryData<
          InfiniteData<ArtifactActivityFeedResult, string | null>
        >(queryKey);
      expect(cached?.pages[0]?.items[0]?.id).toBe(NEW_EVENT_ID);
      expect(queryClient.isFetching({ queryKey })).toBe(0);
    });

    expect(activityRequests()).toHaveLength(MAX_ACTIVITY_REQUESTS_PER_EDIT);
    const cached =
      queryClient.getQueryData<
        InfiniteData<ArtifactActivityFeedResult, string | null>
      >(queryKey);
    expect(cached?.pages).toHaveLength(CACHED_PAGES);
    expect(cached?.pages.at(-1)?.items[0]?.id).toBe(
      `event-${CACHED_PAGES - 1}`
    );
  });
});

function seedLongFeed(queryClient: QueryClient) {
  const queryKey = artifactActivityFeedKeys.detail(ISSUE_ID);
  const pages = Array.from({ length: CACHED_PAGES }, (_, index) =>
    olderPage(index)
  );
  queryClient.setQueryData<
    InfiniteData<ArtifactActivityFeedResult, string | null>
  >(queryKey, {
    pages,
    pageParams: [null, ...pages.slice(0, -1).map((entry) => entry.nextCursor)],
  });
  return queryKey;
}

function page(
  id: string,
  createdAt: string,
  nextCursor: string | null = null
): ArtifactActivityFeedResult {
  return {
    items: [
      {
        id,
        source: ActivityFeedItemSource.Event,
        action: "updated",
        actor: { kind: ActivityFeedActorKind.Human, id: "user-1" },
        before: null,
        after: null,
        payload: null,
        createdAt: new Date(createdAt),
      },
    ],
    nextCursor,
  };
}

function olderPage(index: number): ArtifactActivityFeedResult {
  const createdAt = new Date(Date.UTC(2026, 10, 1, 23 - index)).toISOString();
  return page(`event-${index}`, createdAt, `${CURSOR_PREFIX}${index}`);
}

function activityPageForUrl(url: string): ArtifactActivityFeedResult {
  const cursor = new URL(url, "http://test.local").searchParams.get("cursor");
  if (cursor === null) {
    return page(NEW_EVENT_ID, "2026-11-02T10:00:00.000Z", `${CURSOR_PREFIX}0`);
  }
  const index = Number(cursor.slice(CURSOR_PREFIX.length)) + 1;
  return index < CACHED_PAGES
    ? olderPage(index)
    : page(`event-${index}`, "2026-10-31T00:00:00.000Z");
}

function activityRequests(): string[] {
  return mocks.get.mock.calls
    .map(([url]) => url)
    .filter(
      (url): url is string =>
        typeof url === "string" &&
        url.includes(`/documents/${ISSUE_ID}/activity`)
    );
}
