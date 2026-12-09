import {
  type ArtifactLinkEndpoint,
  ArtifactLinkOrigin,
  type ArtifactLinkWithEndpoints,
  ArtifactSubtype,
  ArtifactType,
  LinkType,
} from "@repo/api/src/types/artifact";
import {
  CollaboratorArtifactType,
  unavailableArtifactCollaborators,
} from "@repo/api/src/types/artifact-collaborators";
import type { CustomFieldReferenceTarget } from "@repo/api/src/types/custom-field";
import { SessionArtifactLinkKind } from "@repo/api/src/types/session-pr-link-metadata";
import { linkedArtifactsServer } from "@repo/app/documents/components/linked-artifacts/__tests__/support/linked-artifacts-server";
import { LINKED_ARTIFACT_ADD_LABEL } from "@repo/app/documents/components/linked-artifacts/linked-artifact-labels";
import {
  linkEndpoint,
  resolvedLink,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/__tests__/support/linked-artifact-fixtures";
import {
  LINKED_ARTIFACT_RELATIONSHIP_LABELS,
  LinkEnd,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/linked-artifact-groups";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { TooltipProvider } from "@repo/design-system/components/ui/tooltip";
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { branchesKeys } from "../../hooks/use-branches";
import { BranchShellDetails } from "../branch-shell-details";
import { populatedDetail } from "../branch-story-metric-fixtures";

const DEP_1_ROW = /DEP-1/;
const SES_7_ROW = /SES-7/;
const ISS_2_ROW = /ISS-2/;

vi.mock("../../hooks/use-branch-shell-collaborators", () => ({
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
const PRODUCED_BY =
  LINKED_ARTIFACT_RELATIONSHIP_LABELS[LinkType.Produces][LinkEnd.Target];
const BRANCH_DETAIL_KEY = [...branchesKeys.details(), "cached-detail"];

function issue(id: string, slug: string, name: string): ArtifactLinkEndpoint {
  return linkEndpoint({
    id,
    name,
    slug,
    subtype: ArtifactSubtype.Feature,
    type: ArtifactType.Document,
  });
}

const PARENT = issue("issue-parent", "ISS-1", "Parent by hand");
const ADDED = issue("issue-added", "ISS-2", "Added inline");
const SESSION = linkEndpoint({
  id: "session-7",
  name: "Worked the branch",
  slug: "SES-7",
  type: ArtifactType.Session,
});
const DEPLOYMENT = linkEndpoint({
  externalUrl: "https://preview.example.test",
  id: "deployment-1",
  name: "Preview",
  slug: "DEP-1",
  type: ArtifactType.Deployment,
});
const ADDED_CANDIDATE: CustomFieldReferenceTarget = {
  artifactType: ArtifactType.Document,
  id: ADDED.id,
  name: ADDED.name,
  slug: ADDED.slug,
  status: "",
  subtype: ArtifactSubtype.Feature,
};

const SEEDED: ArtifactLinkWithEndpoints[] = [
  resolvedLink("parent-link", LinkType.Produces, PARENT, BRANCH),
  {
    ...resolvedLink("session-link", LinkType.RelatesTo, SESSION, BRANCH),
    metadata: { linkKind: SessionArtifactLinkKind.SessionBranch },
  },
  {
    ...resolvedLink("deployment-link", LinkType.Produces, BRANCH, DEPLOYMENT),
    metadata: { origin: ArtifactLinkOrigin.GithubDeployment },
  },
];

function moreActionsFor(slug: string) {
  return screen.queryByRole("button", {
    description: new RegExp(slug),
    name: "More actions",
  });
}

const captured: { queryClient: QueryClient | null } = { queryClient: null };
function CaptureQueryClient() {
  captured.queryClient = useQueryClient();
  return null;
}

describe("Branch Details inline link editing (ISS-12860)", () => {
  it("adds a Produced by link, refreshes the branch detail, then unlinks it", async () => {
    const api = linkedArtifactsServer({
      candidates: [ADDED_CANDIDATE],
      created: () => ({
        ...resolvedLink("added-link", LinkType.Produces, ADDED, BRANCH),
        metadata: { origin: ArtifactLinkOrigin.Manual },
      }),
      links: SEEDED,
    });
    render(
      <AppCoreStoryProviders
        apiRoutes={api.routes}
        queryData={[[BRANCH_DETAIL_KEY, populatedDetail()]]}
      >
        <CaptureQueryClient />
        <TooltipProvider>
          <BranchShellDetails
            detail={{ ...populatedDetail(), artifactId: BRANCH_ARTIFACT_ID }}
            getArtifactHref={(slug) => `/issues/${slug}`}
            getSessionHref={(id) => `/sessions/${id}`}
          />
        </TooltipProvider>
      </AppCoreStoryProviders>
    );
    const user = userEvent.setup();

    expect(
      await screen.findByRole("link", { name: DEP_1_ROW })
    ).toHaveAttribute("href", DEPLOYMENT.externalUrl);
    expect(screen.getByRole("link", { name: SES_7_ROW })).toBeVisible();
    expect(moreActionsFor("ISS-1")).toBeInTheDocument();
    expect(moreActionsFor("SES-7")).toBeNull();
    expect(moreActionsFor("DEP-1")).toBeNull();

    await user.click(
      screen.getByRole("button", { name: LINKED_ARTIFACT_ADD_LABEL })
    );
    await user.click(
      await screen.findByRole("menuitem", { name: PRODUCED_BY })
    );
    await user.click(await screen.findByRole("button", { name: ISS_2_ROW }));
    await waitFor(() => expect(api.count("POST", "/artifact-links")).toBe(1));
    expect(api.matching("POST", "/artifact-links")[0]?.body).toEqual({
      linkType: LinkType.Produces,
      sourceId: ADDED.id,
      targetId: BRANCH_ARTIFACT_ID,
    });
    await waitFor(() =>
      expect(
        captured.queryClient?.getQueryState(BRANCH_DETAIL_KEY)?.isInvalidated
      ).toBe(true)
    );
    await user.keyboard("{Escape}");
    expect(await screen.findByRole("link", { name: ISS_2_ROW })).toBeVisible();

    const added = await waitFor(() => {
      const button = moreActionsFor("ISS-2");
      if (!button) {
        throw new Error("no row menu on the added link yet");
      }
      return button;
    });
    await user.click(added);
    await user.click(await screen.findByRole("menuitem", { name: "Unlink" }));

    await waitFor(() =>
      expect(
        api.matching("DELETE", "/artifact-links").map((r) => r.path)
      ).toEqual(["/artifact-links/added-link"])
    );
    await waitFor(() =>
      expect(screen.queryByRole("link", { name: ISS_2_ROW })).toBeNull()
    );
  });
});
