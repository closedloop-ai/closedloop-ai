import { describe, expect, it } from "vitest";
import {
  type MyTasksListStateInput,
  resolveMyTasksListState,
} from "../my-tasks-list-state";

const SETTLED: MyTasksListStateInput = {
  isArtifactsError: false,
  isArtifactsFetching: false,
  isArtifactsLoading: false,
  isProjectsLoading: false,
  isServerPagedList: false,
  renderableRowCount: 0,
  isRowSourceLoading: false,
  isRowSourceError: false,
  isUserError: false,
  isUserLoading: false,
  mergedTreeData: null,
  rawArtifactCount: 0,
};

describe("resolveMyTasksListState — the server-paged list's row source", () => {
  it("counts the in-flight row source as loading when the page holds no rows", () => {
    const state = resolveMyTasksListState({
      ...SETTLED,
      isServerPagedList: true,
      isRowSourceLoading: true,
      mergedTreeData: null,
      rawArtifactCount: 500,
      renderableRowCount: 0,
    });

    expect(state.isTasksLoading).toBe(true);
    expect(state.hasAnyTasks).toBe(true);
  });

  it("stops loading once the narrowed page lands empty", () => {
    const state = resolveMyTasksListState({
      ...SETTLED,
      isServerPagedList: true,
      isRowSourceLoading: false,
      mergedTreeData: { externalParents: [], nodes: [] },
      rawArtifactCount: 500,
      renderableRowCount: 0,
    });

    expect(state.isTasksLoading).toBe(false);
    expect(state.hasAnyTasks).toBe(true);
  });

  it("does not hold a skeleton over a settled page of document roots", () => {
    const state = resolveMyTasksListState({
      ...SETTLED,
      isArtifactsFetching: true,
      isServerPagedList: true,
      mergedTreeData: { externalParents: [], nodes: [] },
      rawArtifactCount: 500,
      renderableRowCount: 50,
    });

    expect(state.isTasksLoading).toBe(false);
  });

  it("keeps the card view on the documents window", () => {
    const state = resolveMyTasksListState({
      ...SETTLED,
      isServerPagedList: false,
      isRowSourceLoading: true,
      mergedTreeData: null,
      rawArtifactCount: 500,
      renderableRowCount: 500,
    });

    expect(state.isTasksLoading).toBe(false);
  });
});

describe("resolveMyTasksListState — which streams gate the total", () => {
  it("publishes the exact total while the documents read is refetching", () => {
    const state = resolveMyTasksListState({
      ...SETTLED,
      isArtifactsFetching: true,
      isServerPagedList: true,
      rawArtifactCount: 500,
      renderableRowCount: 50,
    });

    expect(state.isTotalSettled).toBe(true);
  });

  it("holds the card view's total while the documents read is refetching", () => {
    const state = resolveMyTasksListState({
      ...SETTLED,
      isArtifactsFetching: true,
      isServerPagedList: false,
      rawArtifactCount: 500,
      renderableRowCount: 500,
    });

    expect(state.isTotalSettled).toBe(false);
  });

  it("holds the server-paged total while the row source is in flight", () => {
    const state = resolveMyTasksListState({
      ...SETTLED,
      isServerPagedList: true,
      isRowSourceLoading: true,
      rawArtifactCount: 500,
      renderableRowCount: 50,
    });

    expect(state.isTotalSettled).toBe(false);
  });
});
