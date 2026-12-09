// @vitest-environment jsdom

import { DocumentType } from "@repo/api/src/types/document";
import { ArtifactList } from "@repo/app/artifacts/components/artifact-list";
import {
  idleSteps,
  RouterSyncedHost,
  restoreNativeReplaceState,
  routerSync,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/__tests__/support/router-sync";
import { ArtifactKind } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import { withPageUrlNavigation } from "@repo/app/shared/test-fixtures/page-url-navigation";
import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const IDLE_STEPS = 30;
const TEST_TIMEOUT_MS = 20_000;
const DOCUMENTS = ["doc-1", "doc-2"].map((id) =>
  createMockDocument({
    id,
    title: `ISS-13074 ${id}`,
    type: DocumentType.Prd,
    updatedAt: new Date(),
  })
);

vi.mock("@repo/app/documents/hooks/use-documents", () => ({
  useBatchUpdateStatus: () => ({ isPending: false, mutateAsync: vi.fn() }),
  useDocuments: () => ({
    data: [],
    isLoading: false,
    isFetching: false,
    isError: false,
    refetch: vi.fn(),
  }),
  useUpdateDocument: () => ({ mutate: vi.fn(), mutateAsync: vi.fn() }),
}));
vi.mock("@repo/app/artifacts/components/artifact-summary", () => ({
  ArtifactSummary: () => null,
}));

beforeEach(() => {
  routerSync.writes = 0;
  window.history.replaceState({}, "", "/org/documents");
  localStorage.clear();
});

afterEach(() => {
  restoreNativeReplaceState();
});

describe("ArtifactList, idle", () => {
  it("settles with no URL writes and no commits", {
    timeout: TEST_TIMEOUT_MS,
  }, async () => {
    let commits = 0;
    render(
      <RouterSyncedHost onCommit={() => (commits += 1)}>
        {() => (
          <ArtifactList
            artifactKind={ArtifactKind.Document}
            documents={DOCUMENTS}
            editHandlers={{}}
            isError={false}
            isFetching={false}
            isLoading={false}
            refetch={vi.fn()}
            searchParams={{}}
            setScrollContainer={vi.fn()}
            sortPersistenceKey="iss-13074-sort"
            storageKey="iss-13074-documents"
          />
        )}
      </RouterSyncedHost>,
      { wrapper: withPageUrlNavigation(AppCoreStoryProviders) }
    );
    expect(await screen.findByText("ISS-13074 doc-1")).toBeInTheDocument();
    await idleSteps(IDLE_STEPS);

    commits = 0;
    routerSync.writes = 0;
    await idleSteps(IDLE_STEPS);

    expect(routerSync.writes).toBe(0);
    expect(commits).toBe(0);
  });
});
