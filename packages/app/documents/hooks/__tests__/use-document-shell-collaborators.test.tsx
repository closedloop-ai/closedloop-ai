import {
  CollaboratorArtifactType,
  unavailableArtifactCollaborators,
} from "@repo/api/src/types/artifact-collaborators";
import { BranchIdentityAvailability } from "@repo/api/src/types/branch-identity";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import {
  COLLABORATOR_NAMES,
  collaboratorsRoute,
  DOCUMENT_ID,
} from "../../components/__tests__/document-shell-details-fixtures";
import { useDocumentShellCollaborators } from "../use-document-shell-collaborators";

const UNAVAILABLE = unavailableArtifactCollaborators(
  CollaboratorArtifactType.Document
);

function renderCollaborators(routes: FixtureRoute[], active = true) {
  const searches: string[] = [];
  const recorded = routes.map(
    (route): FixtureRoute => ({
      ...route,
      respond: (context) => {
        searches.push(context.search);
        return route.respond(context);
      },
    })
  );
  const view = renderHook(
    () => useDocumentShellCollaborators(DOCUMENT_ID, active),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <AppCoreStoryProviders apiRoutes={recorded}>
          {children}
        </AppCoreStoryProviders>
      ),
    }
  );
  return { ...view, searches };
}

describe("useDocumentShellCollaborators", () => {
  it("reads the document's collaborators as a DOCUMENT artifact", async () => {
    const { result, searches } = renderCollaborators([collaboratorsRoute()]);

    await waitFor(() =>
      expect(result.current.collaborators.availability).toBe(
        BranchIdentityAvailability.Complete
      )
    );
    expect(
      result.current.collaborators.people.map((person) => person.displayName)
    ).toEqual(COLLABORATOR_NAMES);
    const params = new URLSearchParams(searches[0]);
    expect(params.get("artifactType")).toBe(CollaboratorArtifactType.Document);
    expect(params.getAll("artifactIds")).toEqual([DOCUMENT_ID]);
  });

  it("reads nothing while inactive", async () => {
    const { result, searches } = renderCollaborators(
      [collaboratorsRoute()],
      false
    );

    await waitFor(() => expect(result.current.fetchStatus).toBe("idle"));
    expect(searches).toEqual([]);
    expect(result.current.collaborators).toEqual(UNAVAILABLE);
  });

  it("is unavailable when the read fails", async () => {
    const { result } = renderCollaborators([
      { ...collaboratorsRoute(), status: 500 },
    ]);

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.collaborators).toEqual(UNAVAILABLE);
  });

  it("is unavailable when the response has no entry for the document", async () => {
    const { result } = renderCollaborators([
      {
        method: "GET",
        path: "/artifacts/collaborators",
        respond: () => ({ results: [] }),
      },
    ]);

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.collaborators).toEqual(UNAVAILABLE);
  });
});
