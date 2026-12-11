// @vitest-environment jsdom

import type { Artifact } from "@repo/api/src/types/artifact";
import { ApproverRole, type User } from "@repo/api/src/types/user";
import type { ArtifactListProps } from "@repo/app/artifacts/components/artifact-list";
import { useArtifactListPopulationRead } from "@repo/app/artifacts/hooks/use-artifact-list-population-read";
import { initialArtifactFilters } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import type { ArtifactListShellController } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-shell-content";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import type { QueryObserverSuccessResult } from "@tanstack/react-query";
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ useDocuments: vi.fn() }));

vi.mock("@repo/app/documents/hooks/use-documents", () => ({
  useDocuments: mocks.useDocuments,
}));

const DOCUMENT = createMockDocument({ id: "document-1" });

describe("ISS-13707 AC-2 AC-6 ArtifactList population read", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    ["no control", {}],
    ["a filter", { filtersActive: true }],
    ["an open filter menu", { filterMenuOpen: true }],
    ["primary grouping", { groupBy: "status" }],
    ["Groups → Project", { groupBy: "project" }],
    ["secondary grouping", { groupBy: "status", secondaryGroupBy: "owner" }],
    ["a sort", { sortActive: true }],
  ] satisfies [string, Partial<ArtifactListShellController>][])(
    "renders a server-paged host's paged rows and reads no population for %s",
    (_name, controllerOverrides) => {
      const paged = createMockDocument({ id: "paged-1" });
      const { result } = renderHook(() =>
        useArtifactListPopulationRead(
          input(controllerOverrides, { rows: [paged] })
        )
      );
      expect(result.current.source).toEqual([paged]);
      expect(mocks.useDocuments).not.toHaveBeenCalled();
    }
  );
});

function input(
  controllerOverrides: Partial<ArtifactListShellController>,
  pagedSource?: Pick<NonNullable<ArtifactListProps["pagedSource"]>, "rows">
): Parameters<typeof useArtifactListPopulationRead>[0] {
  const controller = {
    filters: initialArtifactFilters,
    extensionFilters: {},
    filtersActive: false,
    filterMenuOpen: false,
    groupBy: "none",
    secondaryGroupBy: "none",
    ...controllerOverrides,
  } as ArtifactListShellController;
  const props: ArtifactListProps = {
    documents: [DOCUMENT],
    editHandlers: {},
    isLoading: false,
    isFetching: false,
    isError: false,
    refetch: vi.fn(),
    searchParams: {},
    setScrollContainer: vi.fn(),
    sortPersistenceKey: null,
    storageKey: null,
    ...(pagedSource === undefined
      ? {}
      : {
          pagedSource: pagedSource as NonNullable<
            ArtifactListProps["pagedSource"]
          >,
        }),
  };
  return {
    controller,
    favoritesRead: settledQuery<Artifact[]>([]),
    props,
    userRead: settledQuery<User>({
      id: "user-1",
      clerkId: "clerk-user-1",
      organizationId: "organization-1",
      email: "ada@example.com",
      firstName: "Ada",
      lastName: "Lovelace",
      avatarUrl: null,
      phoneNumber: null,
      role: ApproverRole.Engineer,
      linearId: null,
      slackId: null,
      githubUsername: null,
      active: true,
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    }),
  };
}

function settledQuery<T>(data: T): QueryObserverSuccessResult<T, Error> {
  let result: QueryObserverSuccessResult<T, Error>;
  const refetch = vi.fn(async () => result);
  result = {
    data,
    dataUpdatedAt: 0,
    error: null,
    errorUpdatedAt: 0,
    errorUpdateCount: 0,
    failureCount: 0,
    failureReason: null,
    fetchStatus: "idle",
    isEnabled: true,
    isError: false,
    isFetched: true,
    isFetchedAfterMount: true,
    isFetching: false,
    isInitialLoading: false,
    isLoading: false,
    isLoadingError: false,
    isPaused: false,
    isPending: false,
    isPlaceholderData: false,
    isRefetchError: false,
    isRefetching: false,
    isStale: false,
    isSuccess: true,
    promise: Promise.resolve(data),
    refetch,
    status: "success",
  };
  return result;
}
