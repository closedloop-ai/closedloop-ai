import {
  BranchCommentsState,
  type BranchPageDetail,
  type BranchPrCommentsResponse,
} from "@repo/api/src/types/branch";
import type { BranchSelectedPullRequestIdentity } from "@repo/api/src/types/branch-associated-pull-request";
import { populatedDetail } from "@repo/app/branches/components/branch-story-metric-fixtures";
import { BranchSelectedPullRequestWorkspace } from "@repo/app/branches/components/detail/branch-selected-pull-request-workspace";
import {
  type BranchesDataSource,
  createHttpBranchesDataSource,
} from "@repo/app/branches/data-source/branches-data-source";
import { BranchesDataSourceProvider } from "@repo/app/branches/data-source/provider";
import { useBranchDetail } from "@repo/app/branches/hooks/use-branches";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { render, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { DesktopApi } from "../../types/desktop-api";
import { createLocalBranchesDataSource } from "../local-branches-data-source";

vi.mock(
  "@repo/app/branches/hooks/use-branch-selected-pull-request-files",
  () => ({
    useBranchSelectedPullRequestFiles: () => ({
      data: undefined,
      isError: false,
      isLoading: false,
      refetch: vi.fn(),
    }),
  })
);

const BRANCH_ID = "owner%2Frepo::feature";

describe("local Branches comments from a loaded detail", () => {
  it("answers exactly as the comments read does for the same detail", async () => {
    const source = localSource(detailFixture());
    const loaded = detailFixture();

    expect(source.commentsFromDetail?.(BRANCH_ID, loaded)).toEqual(
      await source.comments(BRANCH_ID)
    );
  });

  it("applies the selected-pull-request suppression the comments read applies", async () => {
    const source = localSource(detailFixture());
    const selection = {
      repositoryFullName: "owner/repo",
      pullRequestNumber: 9999,
    };

    const projected = source.commentsFromDetail?.(
      BRANCH_ID,
      detailFixture(),
      selection
    );

    expect(projected).toEqual(await source.comments(BRANCH_ID, selection));
    expect(projected?.prNumber).toBeNull();
  });

  it("declines a detail for another branch", () => {
    const source = localSource(detailFixture());

    expect(
      source.commentsFromDetail?.(BRANCH_ID, {
        ...detailFixture(),
        id: "owner%2Frepo::other",
      })
    ).toBeNull();
  });

  it("leaves the HTTP source on its real comments request", () => {
    const source = createHttpBranchesDataSource({} as never);

    expect(source.commentsFromDetail).toBeUndefined();
  });
});

describe("selected-PR workspace under the local adapter", () => {
  it("reads the full branch detail once for a cold detail and its comments state", async () => {
    const detailIpc = vi.fn(() => Promise.resolve(detailFixture()));
    const onComments = vi.fn();
    const source = localSource(detailFixture(), detailIpc);

    render(
      <AppCoreStoryProviders>
        <BranchesDataSourceProvider dataSource={source}>
          <Mounted onComments={onComments} />
        </BranchesDataSourceProvider>
      </AppCoreStoryProviders>
    );

    await waitFor(() => {
      const last = onComments.mock.calls.at(-1)?.[0] as
        | { comments?: BranchPrCommentsResponse }
        | undefined;
      expect(last?.comments?.state).toBe(BranchCommentsState.UnsyncedUnknown);
    });
    expect(detailIpc).toHaveBeenCalledTimes(1);
  });

  it("reads the selected pull request's detail once and projects its comments from it", async () => {
    const detailIpc = vi.fn(() => Promise.resolve(detailFixture()));
    const onComments = vi.fn();
    const source = localSource(detailFixture(), detailIpc);
    const { selectedPullRequest } = detailFixture();
    const selection = {
      repositoryFullName: selectedPullRequest?.repositoryFullName ?? "",
      pullRequestNumber: selectedPullRequest?.number ?? 0,
    };

    render(
      <AppCoreStoryProviders>
        <BranchesDataSourceProvider dataSource={source}>
          <Mounted onComments={onComments} selection={selection} />
        </BranchesDataSourceProvider>
      </AppCoreStoryProviders>
    );

    await waitFor(() => {
      const last = onComments.mock.calls.at(-1)?.[0] as
        | { comments?: BranchPrCommentsResponse }
        | undefined;
      expect(last?.comments?.prNumber).toBe(selection.pullRequestNumber);
    });
    expect(detailIpc).toHaveBeenCalledTimes(2);
  });

  it("keeps the extra detail read when the source has no projection", async () => {
    const detailIpc = vi.fn(() => Promise.resolve(detailFixture()));
    const onComments = vi.fn();
    const { commentsFromDetail: _omitted, ...legacy } = localSource(
      detailFixture(),
      detailIpc
    );

    render(
      <AppCoreStoryProviders>
        <BranchesDataSourceProvider dataSource={legacy}>
          <Mounted onComments={onComments} />
        </BranchesDataSourceProvider>
      </AppCoreStoryProviders>
    );

    await waitFor(() => expect(detailIpc).toHaveBeenCalledTimes(2));
  });
});

function Mounted({
  onComments,
  selection,
}: {
  onComments: (context: unknown) => void;
  selection?: BranchSelectedPullRequestIdentity;
}) {
  const detail = useBranchDetail(BRANCH_ID);
  return detail.data ? (
    <BranchSelectedPullRequestWorkspace
      branchId={BRANCH_ID}
      detail={detail.data}
      onCommentsContextChange={onComments}
      selection={selection}
    />
  ) : null;
}

function localSource(
  detail: BranchPageDetail,
  detailIpc = vi.fn(() => Promise.resolve(detail))
): BranchesDataSource {
  return createLocalBranchesDataSource({
    branchesApi: { detail: detailIpc },
  } as unknown as Pick<DesktopApi, "branchesApi">);
}

function detailFixture(): BranchPageDetail {
  return { ...populatedDetail(), id: BRANCH_ID };
}
