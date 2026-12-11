import type { BranchPageDetail } from "@repo/api/src/types/branch";
import {
  BranchSelectedPullRequestReadAvailability,
  BranchSelectedPullRequestUnavailableSource,
} from "@repo/api/src/types/branch-selected-pull-request-files";
import { SelectedPullRequestEvidenceUnavailableReason } from "@repo/api/src/types/selected-pull-request-evidence";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import { createDeferred } from "@repo/app/shared/test-fixtures/deferred";
import { createTestQueryClient } from "@repo/app/shared/test-utils";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { BranchesDataSourceProvider } from "../../../data-source/provider";
import {
  makeCommentsResponse,
  makeDetail,
  makeSelectedPullRequest,
} from "../../__tests__/branch-detail-page.fixtures";
import { fakeBranchesSource } from "../../__tests__/branch-shell-integration-test-helpers";
import { BranchSelectedPullRequestWorkspace } from "../branch-selected-pull-request-workspace";

const initialDetail = makeDetail({
  selectedPullRequest: makeSelectedPullRequest(),
});

describe("Files changed detail refresh ownership", () => {
  it.each([
    "branch",
    "organization",
    "pull request",
    "unmount",
    "round trip",
  ] as const)(
    "does not refetch the previous files after changing %s during refresh",
    async (change) => {
      const fixture = refreshFixture();
      const refreshDetails = createDeferred<void>();
      const onRefreshDetails = vi.fn(() => refreshDetails.promise);
      const mount = (detail: BranchPageDetail, cacheScope: string) => (
        <AppCoreStoryProviders apiRoutes={fixture.routes}>
          <BranchSelectedPullRequestWorkspace
            branchId={detail.id}
            detail={detail}
            onRefreshDetails={onRefreshDetails}
            queryIdentity={{ cacheScope }}
          />
        </AppCoreStoryProviders>
      );
      const view = render(mount(initialDetail, "org:a"));
      const refresh = await screen.findByRole("button", {
        name: "Refresh branch details",
      });
      fireEvent.click(refresh);
      expect(onRefreshDetails).toHaveBeenCalledOnce();
      expect(refresh).toBeDisabled();
      expect(fixture.fileReads).toHaveLength(1);

      if (change === "unmount") {
        view.unmount();
      } else {
        let next = initialDetail;
        let cacheScope = "org:a";
        if (change === "branch" || change === "round trip") {
          next = { ...initialDetail, id: "b-2" };
        } else if (change === "organization") {
          cacheScope = "org:b";
        } else {
          next = {
            ...initialDetail,
            selectedPullRequest: makeSelectedPullRequest({
              id: "owner/repo#43",
              number: 43,
            }),
          };
        }
        view.rerender(mount(next, cacheScope));
        await waitFor(() => expect(fixture.fileReads).toHaveLength(2));
        if (change === "round trip") {
          view.rerender(mount(initialDetail, "org:a"));
        }
      }
      const readsBeforeSettling = [...fixture.fileReads];
      await act(async () => refreshDetails.resolve());
      expect(fixture.fileReads).toEqual(readsBeforeSettling);
    }
  );

  it.each(["query client", "source"] as const)(
    "does not refresh files after the injected %s changes",
    async (change) => {
      const fixture = refreshFixture();
      const refreshDetails = createDeferred<void>();
      const client = createTestQueryClient();
      const replacementClient = createTestQueryClient();
      const source = { ...fakeBranchesSource, scope: "source:a" };
      const replacementSource = { ...fakeBranchesSource, scope: "source:b" };
      const mount = (replaced: boolean) => (
        <AppCoreStoryProviders apiRoutes={fixture.routes}>
          <BranchesDataSourceProvider
            dataSource={
              replaced && change === "source" ? replacementSource : source
            }
            queryClient={
              replaced && change === "query client" ? replacementClient : client
            }
            queryIdentity={{ cacheScope: "org:a" }}
          >
            <BranchSelectedPullRequestWorkspace
              branchId={initialDetail.id}
              detail={initialDetail}
              onRefreshDetails={() => refreshDetails.promise}
            />
          </BranchesDataSourceProvider>
        </AppCoreStoryProviders>
      );
      const view = render(mount(false));
      fireEvent.click(
        await screen.findByRole("button", { name: "Refresh branch details" })
      );
      expect(fixture.fileReads).toHaveLength(1);
      view.rerender(mount(true));
      const readsBeforeSettling = [...fixture.fileReads];
      await act(async () => refreshDetails.resolve());
      expect(fixture.fileReads).toEqual(readsBeforeSettling);
    }
  );

  it.each([false, true])(
    "refreshes explicit selected-PR details before files, detail read fails: %s",
    async (fails) => {
      const fixture = refreshFixture();
      const refreshDetails = createDeferred<void>();
      const detailRead = vi.fn().mockResolvedValue(initialDetail);
      const onRefreshDetails = vi.fn();
      const source = { ...fakeBranchesSource, detail: detailRead };
      render(
        <AppCoreStoryProviders apiRoutes={fixture.routes}>
          <BranchesDataSourceProvider dataSource={source}>
            <BranchSelectedPullRequestWorkspace
              branchId={initialDetail.id}
              detail={initialDetail}
              onRefreshDetails={onRefreshDetails}
              selection={{
                repositoryFullName: "owner/repo",
                pullRequestNumber: 42,
              }}
            />
          </BranchesDataSourceProvider>
        </AppCoreStoryProviders>
      );
      const refresh = await screen.findByRole("button", {
        name: "Refresh branch details",
      });
      expect(detailRead).toHaveBeenCalledOnce();
      detailRead.mockImplementationOnce(async () => {
        await refreshDetails.promise;
        if (fails) {
          throw new Error("Selected details unavailable");
        }
        return initialDetail;
      });
      fireEvent.click(refresh);
      expect(detailRead).toHaveBeenCalledTimes(2);
      expect(refresh).toBeDisabled();
      expect(fixture.fileReads).toHaveLength(1);
      expect(onRefreshDetails).not.toHaveBeenCalled();
      await act(async () => refreshDetails.resolve());
      if (fails) {
        expect(
          await screen.findByText("Pull request details unavailable")
        ).toBeVisible();
        expect(fixture.fileReads).toHaveLength(1);
      } else {
        await waitFor(() => expect(fixture.fileReads).toHaveLength(2));
      }
    }
  );

  it("refetches files after the same owner's authoritative details finish refreshing", async () => {
    const fixture = refreshFixture();
    const refreshDetails = createDeferred<void>();
    const onRefreshDetails = vi.fn(() => refreshDetails.promise);
    render(
      <AppCoreStoryProviders apiRoutes={fixture.routes}>
        <BranchSelectedPullRequestWorkspace
          branchId={initialDetail.id}
          detail={initialDetail}
          onRefreshDetails={onRefreshDetails}
          queryIdentity={{ cacheScope: "org:a" }}
        />
      </AppCoreStoryProviders>
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Refresh branch details" })
    );
    expect(fixture.fileReads).toHaveLength(1);
    await act(async () => refreshDetails.resolve());
    await waitFor(() => expect(fixture.fileReads).toHaveLength(2));
  });
});

function refreshFixture() {
  const fileReads: string[] = [];
  const routes: FixtureRoute[] = [
    {
      method: "GET",
      path: "/branches/*",
      respond: ({ pathname, search }) => {
        if (pathname.endsWith("/selected-pull-request/files")) {
          fileReads.push(`${pathname}${search}`);
          return {
            status: BranchSelectedPullRequestReadAvailability.Unavailable,
            source: BranchSelectedPullRequestUnavailableSource.Evidence,
            reason: SelectedPullRequestEvidenceUnavailableReason.StaleRevision,
          };
        }
        if (pathname.endsWith("/comments")) {
          return makeCommentsResponse("b-1");
        }
        return initialDetail;
      },
    },
  ];
  return { fileReads, routes };
}
