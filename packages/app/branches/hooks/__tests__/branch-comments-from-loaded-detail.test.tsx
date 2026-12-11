import {
  BranchCommentsState,
  type BranchPageDetail,
  type BranchPrCommentsResponse,
} from "@repo/api/src/types/branch";
import { QueryClient } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { useEffect, useRef } from "react";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../shared/api/api-error";
import { AppCoreStoryProviders } from "../../../shared/storybook/decorators";
import { makeBranchDetail } from "../../__tests__/branch-fixtures";
import type { BranchesDataSource } from "../../data-source/branches-data-source";
import { BranchesDataSourceProvider } from "../../data-source/provider";
import { readCommentsFromLoadedDetail } from "../branch-comments-from-loaded-detail";
import {
  branchesKeys,
  selectedPullRequestDetailKey,
  useBranchComments,
  useBranchDetail,
} from "../use-branches";

const BRANCH_ID = "acme%2Fweb::feature";
const SELECTION = { repositoryFullName: "acme/web", pullRequestNumber: 7 };
const SCOPE = "local";
const NOT_FOUND_CODE = "LOCAL_BRANCH_NOT_FOUND";

describe("readCommentsFromLoadedDetail", () => {
  it("projects from a settled detail", () => {
    const { client, project } = setup();
    client.setQueryData(branchesKeys.detail(SCOPE, BRANCH_ID), detail());

    expect(read(client, project)).toEqual(comments());
    expect(project).toHaveBeenCalledWith(BRANCH_ID, detail(), undefined);
  });

  it("does not project when nothing is cached", () => {
    const { client, project } = setup();

    expect(read(client, project)).toBeNull();
    expect(project).not.toHaveBeenCalled();
  });

  it("does not project from an invalidated detail", () => {
    const { client, project } = setup();
    client.setQueryData(branchesKeys.detail(SCOPE, BRANCH_ID), detail());
    client.invalidateQueries({
      queryKey: branchesKeys.detail(SCOPE, BRANCH_ID),
      refetchType: "none",
    });

    expect(read(client, project)).toBeNull();
    expect(project).not.toHaveBeenCalled();
  });

  it("does not project while the detail is refetching", () => {
    const { client, project } = setup();
    const key = branchesKeys.detail(SCOPE, BRANCH_ID);
    client.setQueryData(key, detail());
    const pending = client.fetchQuery({
      queryKey: key,
      queryFn: () => new Promise<BranchPageDetail>(() => undefined),
      staleTime: 0,
    });
    pending.catch(() => undefined);

    expect(read(client, project)).toBeNull();
    expect(project).not.toHaveBeenCalled();
  });

  it("does not reuse a detail cached for a different selection", () => {
    const { client, project } = setup();
    client.setQueryData(branchesKeys.detail(SCOPE, BRANCH_ID), detail());

    expect(read(client, project, SELECTION)).toBeNull();
    expect(project).not.toHaveBeenCalled();
  });

  it("reuses the detail cached for the same selection", () => {
    const { client, project } = setup();
    client.setQueryData(selectedKey(), detail());

    expect(read(client, project, SELECTION)).toEqual(comments());
    expect(project).toHaveBeenCalledWith(BRANCH_ID, detail(), SELECTION);
  });

  it("does not project from a selected-PR response that is not a full detail", () => {
    const { client, project } = setup();
    client.setQueryData(selectedKey(), { selectedPullRequest: null });

    expect(read(client, project, SELECTION)).toBeNull();
    expect(project).not.toHaveBeenCalled();
  });

  it("returns null for a source without a projection", () => {
    const client = new QueryClient();
    client.setQueryData(branchesKeys.detail(SCOPE, BRANCH_ID), detail());

    expect(
      readCommentsFromLoadedDetail({
        queryClient: client,
        dataSource: {},
        detailKey: branchesKeys.detail(SCOPE, BRANCH_ID),
        id: BRANCH_ID,
      })
    ).toBeNull();
  });

  it("does not project from a detail whose refetch failed with a 404", async () => {
    const { client, project } = setup();
    const key = branchesKeys.detail(SCOPE, BRANCH_ID);
    client.setQueryData(key, detail());
    await client
      .fetchQuery({
        queryKey: key,
        queryFn: () => Promise.reject(notFound()),
        staleTime: 0,
        retry: false,
      })
      .catch(() => undefined);
    expect(client.getQueryState(key)).toMatchObject({ status: "error" });
    expect(client.getQueryData(key)).toBeDefined();

    expect(read(client, project)).toBeNull();
    expect(project).not.toHaveBeenCalled();
  });

  it("does not project from a detail that never loaded because the branch is missing", async () => {
    const { client, project } = setup();
    const key = branchesKeys.detail(SCOPE, BRANCH_ID);
    await client
      .fetchQuery({
        queryKey: key,
        queryFn: () => Promise.reject(notFound()),
        retry: false,
      })
      .catch(() => undefined);

    expect(read(client, project)).toBeNull();
    expect(project).not.toHaveBeenCalled();
  });

  it("defers to the caller when the source declines the detail", () => {
    const { client, project } = setup(null);
    client.setQueryData(branchesKeys.detail(SCOPE, BRANCH_ID), detail());

    expect(read(client, project)).toBeNull();
    expect(project).toHaveBeenCalledOnce();
  });
});

describe("useBranchComments with a loaded detail", () => {
  it("serves comments from the loaded detail without a second detail read", async () => {
    const source = makeSource({ projects: true });

    renderMounted(source);

    await waitFor(() =>
      expect(screen.getByTestId("comments")).toHaveTextContent(
        `comments:${BRANCH_ID}`
      )
    );
    expect(source.detail).toHaveBeenCalledOnce();
    expect(source.comments).not.toHaveBeenCalled();
    expect(source.commentsFromDetail).toHaveBeenCalledOnce();
  });

  it("keeps the comments request for a source with no projection", async () => {
    const source = makeSource({ projects: false });

    renderMounted(source);

    await waitFor(() => expect(source.comments).toHaveBeenCalledOnce());
    expect(source.detail).toHaveBeenCalledOnce();
  });

  it("falls back to comments when the projection declines the detail", async () => {
    const source = makeSource({ projects: true, projection: null });

    renderMounted(source);

    await waitFor(() => expect(source.comments).toHaveBeenCalledOnce());
    expect(source.commentsFromDetail).toHaveBeenCalledOnce();
  });
});

describe("useBranchComments for a missing branch", () => {
  it("falls back to comments and surfaces the 404 without placeholder data", async () => {
    const missing = notFound();
    const source = makeSource({ projects: true });
    source.detail.mockResolvedValueOnce(detail()).mockRejectedValue(missing);
    source.comments.mockRejectedValue(missing);

    renderMissing(source);

    await waitFor(() =>
      expect(screen.getByTestId("comments")).toHaveTextContent(
        `error:404:${NOT_FOUND_CODE}`
      )
    );
    expect(source.comments).toHaveBeenCalledOnce();
    expect(source.commentsFromDetail).not.toHaveBeenCalled();
    expect(screen.getByTestId("comments")).not.toHaveTextContent("comments:");
  });
});

function notFound() {
  return new ApiError("Branch not found", 404, NOT_FOUND_CODE);
}

function renderMissing(source: BranchesDataSource) {
  function Probe() {
    const detailQuery = useBranchDetail(BRANCH_ID, { retry: false });
    const { data, isError, refetch } = detailQuery;
    const refetched = useRef(false);
    useEffect(() => {
      if (data && !refetched.current) {
        refetched.current = true;
        refetch();
      }
    }, [data, refetch]);
    return isError ? <CommentsProbe /> : null;
  }
  function CommentsProbe() {
    const query = useBranchComments(BRANCH_ID, { retry: false });
    const error = query.error instanceof ApiError ? query.error : null;
    return (
      <span data-testid="comments">
        {query.data ? `comments:${query.data.branchId}` : null}
        {error ? `error:${error.status}:${error.code}` : null}
      </span>
    );
  }
  render(
    <AppCoreStoryProviders>
      <BranchesDataSourceProvider dataSource={source}>
        <Probe />
      </BranchesDataSourceProvider>
    </AppCoreStoryProviders>
  );
}

function renderMounted(source: BranchesDataSource) {
  function Probe() {
    const detailQuery = useBranchDetail(BRANCH_ID);
    return detailQuery.data ? <CommentsProbe /> : null;
  }
  function CommentsProbe() {
    const query = useBranchComments(BRANCH_ID);
    return (
      <span data-testid="comments">
        {query.data ? `comments:${query.data.branchId}` : "comments:none"}
      </span>
    );
  }
  render(
    <AppCoreStoryProviders>
      <BranchesDataSourceProvider dataSource={source}>
        <Probe />
      </BranchesDataSourceProvider>
    </AppCoreStoryProviders>
  );
}

function makeSource({
  projects,
  projection = comments(),
}: {
  projects: boolean;
  projection?: BranchPrCommentsResponse | null;
}) {
  return {
    scope: SCOPE,
    detail: vi.fn(() => Promise.resolve(detail())),
    comments: vi.fn(() => Promise.resolve(comments())),
    ...(projects ? { commentsFromDetail: vi.fn(() => projection) } : {}),
  } as unknown as BranchesDataSource & {
    detail: ReturnType<typeof vi.fn>;
    comments: ReturnType<typeof vi.fn>;
    commentsFromDetail: ReturnType<typeof vi.fn>;
  };
}

function setup(projection: BranchPrCommentsResponse | null = comments()) {
  return {
    client: new QueryClient(),
    project: vi.fn(
      (_id: string, _detail: BranchPageDetail, _options?: unknown) => projection
    ),
  };
}

function read(
  client: QueryClient,
  project: NonNullable<BranchesDataSource["commentsFromDetail"]>,
  selection?: typeof SELECTION
) {
  return readCommentsFromLoadedDetail({
    queryClient: client,
    dataSource: { commentsFromDetail: project },
    detailKey: selection
      ? selectedKey()
      : branchesKeys.detail(SCOPE, BRANCH_ID),
    id: BRANCH_ID,
    selection,
  });
}

function selectedKey() {
  return selectedPullRequestDetailKey(SCOPE, BRANCH_ID, undefined, SELECTION);
}

function detail() {
  return makeBranchDetail({ id: BRANCH_ID });
}

function comments(): BranchPrCommentsResponse {
  return {
    branchId: BRANCH_ID,
    state: BranchCommentsState.UnsyncedUnknown,
    comments: [],
    budget: {
      maxComments: 100,
      pageSize: 50,
      maxBodyBytes: 16_384,
      maxResponseBytes: 524_288,
      providerTruncated: false,
      responseTruncated: false,
      omittedComments: 0,
      bodyTruncatedCount: 0,
    },
    providerProofedAt: null,
    stale: false,
    mixedProjection: false,
    prNumber: null,
    prUrl: null,
  };
}
