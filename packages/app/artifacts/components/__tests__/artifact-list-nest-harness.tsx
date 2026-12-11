import type { DocumentWithProject } from "@repo/api/src/types/document";
import { ArtifactList } from "@repo/app/artifacts/components/artifact-list";
import { documentKeys } from "@repo/app/documents/hooks/document-keys";
import type { ArtifactKind } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import type { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { useQuery } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { vi } from "vitest";

export function renderNestList({
  documents,
  enabledFlags,
  kind,
  label,
  nestedRows,
  routes,
}: {
  documents:
    | ReturnType<typeof createMockDocument>[]
    | (() => DocumentWithProject[]);
  enabledFlags?: readonly string[];
  kind: typeof ArtifactKind.Document | typeof ArtifactKind.Issue;
  label: string;
  nestedRows?: boolean;
  routes: FixtureRoute[];
}) {
  const navigation = createMemoryNavigation({
    initialPath: "/org/documents",
    orgSlug: "org",
  });
  render(
    <AppCoreStoryProviders
      apiRoutes={routes}
      enabledFlags={enabledFlags}
      navigationAdapter={navigation.adapter}
    >
      <NestListHost
        documents={documents}
        kind={kind}
        label={label}
        nestedRows={nestedRows}
      />
    </AppCoreStoryProviders>
  );
}

function NestListHost({
  documents,
  kind,
  label,
  nestedRows,
}: {
  documents:
    | ReturnType<typeof createMockDocument>[]
    | (() => DocumentWithProject[]);
  enabledFlags?: readonly string[];
  kind: typeof ArtifactKind.Document | typeof ArtifactKind.Issue;
  label: string;
  nestedRows?: boolean;
}) {
  const read = useQuery({
    queryKey: [...documentKeys.lists(), "iss-14196-test", label],
    queryFn: () => (typeof documents === "function" ? documents() : documents),
  });
  return (
    <ArtifactList
      artifactKind={kind}
      documents={read.data ?? []}
      editHandlers={{}}
      isError={false}
      isFetching={false}
      isLoading={read.data === undefined}
      nestedRows={nestedRows}
      refetch={vi.fn()}
      searchParams={{}}
      setScrollContainer={vi.fn()}
      sortPersistenceKey={`iss-13479-${label}-sort`}
      storageKey={`iss-13479-${label}`}
    />
  );
}

export function gridRow(artifactId: string): HTMLElement {
  const row = document.querySelector<HTMLElement>(
    `[data-grid-row-id="${artifactId}"]`
  );
  if (!row) {
    throw new Error(`missing grid row ${artifactId}`);
  }
  return row;
}
