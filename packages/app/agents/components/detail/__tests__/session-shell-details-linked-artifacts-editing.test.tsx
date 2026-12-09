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
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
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
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { AgentSessionCapability } from "../../../data-source/agent-sessions-data-source";
import { createAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
import { SessionShellDetails } from "../session-shell-details";

const PRD_2_ROW = /PRD-2/;
const PRD_3_ROW = /PRD-3/;

const unavailable = unavailableArtifactCollaborators(
  CollaboratorArtifactType.Session
);
vi.mock("../../../hooks/use-session-shell-collaborators", () => ({
  useSessionShellCollaborators: () => ({ collaborators: unavailable }),
}));
vi.mock("../../../data-source/provider", async (importOriginal) => {
  const source = () => ({
    scope: "desktop-cloud-primary:test",
    capabilitiesForSession: () => ({
      [AgentSessionCapability.LinkedArtifacts]: true,
    }),
  });
  return {
    ...(await importOriginal<typeof import("../../../data-source/provider")>()),
    useAgentSessionsDataSource: source,
    useAgentSessionsDataSourceOptional: source,
  };
});

const session = createAgentSessionDetailFixture();
const SESSION = linkEndpoint({ id: session.id, type: ArtifactType.Session });
const RELATED_TO =
  LINKED_ARTIFACT_RELATIONSHIP_LABELS[LinkType.RelatesTo][LinkEnd.Source];

function prd(id: string, slug: string, name: string): ArtifactLinkEndpoint {
  return linkEndpoint({
    id,
    name,
    slug,
    subtype: ArtifactSubtype.Prd,
    type: ArtifactType.Document,
  });
}

const LEGACY = prd("doc-legacy", "PRD-1", "Linked by hand");
const SLUG_LANE = prd("doc-slug", "PRD-2", "Referenced by slug");
const ADDED = prd("doc-added", "PRD-3", "Added inline");
const ADDED_CANDIDATE: CustomFieldReferenceTarget = {
  artifactType: ArtifactType.Document,
  id: ADDED.id,
  name: ADDED.name,
  slug: ADDED.slug,
  status: "",
  subtype: ArtifactSubtype.Prd,
};

const SEEDED: ArtifactLinkWithEndpoints[] = [
  resolvedLink("legacy-link", LinkType.Produces, LEGACY, SESSION),
  {
    ...resolvedLink("slug-link", LinkType.RelatesTo, SESSION, SLUG_LANE),
    metadata: { isPrimary: false, method: "slug", role: "referenced" },
  },
];

function moreActionsFor(slug: string) {
  return screen.queryByRole("button", {
    description: new RegExp(slug),
    name: "More actions",
  });
}

describe("Session Details inline link editing (ISS-12860)", () => {
  it("adds a Related to link, draws it after the reread, then unlinks it", async () => {
    const api = linkedArtifactsServer({
      candidates: [ADDED_CANDIDATE],
      created: () => ({
        ...resolvedLink("added-link", LinkType.RelatesTo, SESSION, ADDED),
        metadata: { origin: ArtifactLinkOrigin.Manual },
      }),
      links: SEEDED,
    });
    render(
      <AppCoreStoryProviders apiRoutes={api.routes}>
        <TooltipProvider>
          <SessionShellDetails
            buildArtifactHref={(artifact) => `/prds/${artifact.slug}`}
            displayedStatus={SESSION_STATUS.INACTIVE}
            session={session}
          />
        </TooltipProvider>
      </AppCoreStoryProviders>
    );
    const user = userEvent.setup();

    expect(await screen.findByRole("link", { name: PRD_2_ROW })).toBeVisible();
    expect(moreActionsFor("PRD-1")).toBeInTheDocument();
    expect(moreActionsFor("PRD-2")).toBeNull();

    await user.click(
      screen.getByRole("button", { name: LINKED_ARTIFACT_ADD_LABEL })
    );
    await user.click(await screen.findByRole("menuitem", { name: RELATED_TO }));
    await user.click(await screen.findByRole("button", { name: PRD_3_ROW }));
    await waitFor(() => expect(api.count("POST", "/artifact-links")).toBe(1));
    expect(api.matching("POST", "/artifact-links")[0]?.body).toEqual({
      linkType: LinkType.RelatesTo,
      sourceId: session.id,
      targetId: ADDED.id,
    });
    await user.keyboard("{Escape}");
    expect(await screen.findByRole("link", { name: PRD_3_ROW })).toBeVisible();

    const added = await waitFor(() => {
      const button = moreActionsFor("PRD-3");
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
      expect(screen.queryByRole("link", { name: PRD_3_ROW })).toBeNull()
    );
  });
});
