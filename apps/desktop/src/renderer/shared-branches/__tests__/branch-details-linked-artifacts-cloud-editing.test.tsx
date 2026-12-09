import { TooltipProvider } from "@closedloop-ai/design-system/components/ui/tooltip";
import {
  ArtifactLinkOrigin,
  ArtifactSubtype,
  ArtifactType,
  LinkType,
} from "@repo/api/src/types/artifact";
import {
  CollaboratorArtifactType,
  unavailableArtifactCollaborators,
} from "@repo/api/src/types/artifact-collaborators";
import { BranchShellDetails } from "@repo/app/branches/components/branch-shell-details";
import { populatedDetail } from "@repo/app/branches/components/branch-story-metric-fixtures";
import { createHttpBranchesDataSource } from "@repo/app/branches/data-source/branches-data-source";
import { BranchesDataSourceProvider } from "@repo/app/branches/data-source/provider";
import { branchesKeys } from "@repo/app/branches/hooks/use-branches";
import { linkedArtifactsServer } from "@repo/app/documents/components/linked-artifacts/__tests__/support/linked-artifacts-server";
import { LINKED_ARTIFACT_ADD_LABEL } from "@repo/app/documents/components/linked-artifacts/linked-artifact-labels";
import { useApiClient } from "@repo/app/shared/api/use-api-client";
import {
  linkEndpoint,
  resolvedLink,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/__tests__/support/linked-artifact-fixtures";
import {
  LINKED_ARTIFACT_RELATIONSHIP_LABELS,
  LinkEnd,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/linked-artifact-groups";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { QueryClient } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { type ReactNode, useMemo } from "react";
import { describe, expect, it, vi } from "vitest";

const ISS_2_ROW = /ISS-2/;

vi.mock("@repo/app/branches/hooks/use-branch-shell-collaborators", () => ({
  useBranchShellCollaborators: () => ({
    collaborators: unavailableArtifactCollaborators(
      CollaboratorArtifactType.Branch
    ),
  }),
}));

const BRANCH_ARTIFACT_ID = "branch-artifact-1";
const BRANCH = linkEndpoint({
  id: BRANCH_ARTIFACT_ID,
  type: ArtifactType.Branch,
});
const ADDED = linkEndpoint({
  id: "issue-added",
  name: "Added inline",
  slug: "ISS-2",
  subtype: ArtifactSubtype.Feature,
  type: ArtifactType.Document,
});
const PRODUCED_BY =
  LINKED_ARTIFACT_RELATIONSHIP_LABELS[LinkType.Produces][LinkEnd.Target];
const BRANCH_DETAIL_KEY = [...branchesKeys.details(), "cached-detail"];

function CloudSource({
  children,
  queryClient,
}: {
  children: ReactNode;
  queryClient: QueryClient;
}) {
  const apiClient = useApiClient();
  const source = useMemo(
    () => createHttpBranchesDataSource(apiClient),
    [apiClient]
  );
  return (
    <BranchesDataSourceProvider dataSource={source} queryClient={queryClient}>
      {children}
    </BranchesDataSourceProvider>
  );
}

describe("Branch Details inline link editing under the desktop cloud source", () => {
  it("adds and unlinks, rereading the table and refreshing the injected branch detail", async () => {
    const branchesClient = new QueryClient();
    branchesClient.setQueryData(BRANCH_DETAIL_KEY, populatedDetail());
    const api = linkedArtifactsServer({
      candidates: [
        {
          artifactType: ArtifactType.Document,
          id: ADDED.id,
          name: ADDED.name,
          slug: ADDED.slug,
          status: "",
          subtype: ArtifactSubtype.Feature,
        },
      ],
      created: () => ({
        ...resolvedLink("added-link", LinkType.Produces, ADDED, BRANCH),
        metadata: { origin: ArtifactLinkOrigin.Manual },
      }),
      links: [],
    });
    render(
      <AppCoreStoryProviders apiRoutes={api.routes}>
        <CloudSource queryClient={branchesClient}>
          <TooltipProvider>
            <BranchShellDetails
              detail={{ ...populatedDetail(), artifactId: BRANCH_ARTIFACT_ID }}
              getArtifactHref={(slug) => `/issues/${slug}`}
            />
          </TooltipProvider>
        </CloudSource>
      </AppCoreStoryProviders>
    );

    openMenu(
      await screen.findByRole("button", { name: LINKED_ARTIFACT_ADD_LABEL })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: PRODUCED_BY }));
    fireEvent.click(await screen.findByRole("button", { name: ISS_2_ROW }));
    await waitFor(() =>
      expect(
        branchesClient.getQueryState(BRANCH_DETAIL_KEY)?.isInvalidated
      ).toBe(true)
    );
    fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "Escape",
    });
    expect(await screen.findByRole("link", { name: ISS_2_ROW })).toBeTruthy();

    branchesClient.setQueryData(BRANCH_DETAIL_KEY, populatedDetail());
    openMenu(
      await screen.findByRole("button", {
        description: ISS_2_ROW,
        name: "More actions",
      })
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: "Unlink" }));

    await waitFor(() =>
      expect(screen.queryByRole("link", { name: ISS_2_ROW })).toBeNull()
    );
    expect(branchesClient.getQueryState(BRANCH_DETAIL_KEY)?.isInvalidated).toBe(
      true
    );
    expect(
      api.matching("DELETE", "/artifact-links").map((r) => r.path)
    ).toEqual(["/artifact-links/added-link"]);
  });
});

function openMenu(trigger: HTMLElement) {
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
}
