import {
  CollaboratorArtifactType,
  DirectCollaboratorSource,
} from "@repo/api/src/types/artifact-collaborators";
import {
  BranchIdentityAvailability,
  BranchPersonProvider,
} from "@repo/api/src/types/branch-identity";
import type { DocumentDetail } from "@repo/api/src/types/document";
import { ENTITY_ID } from "@repo/app/custom-fields/lib/__tests__/custom-field-details-fixtures";
import { useDocumentMetadata } from "@repo/app/documents/hooks/use-document-metadata";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import { DocumentShellDetails } from "../document-shell-details";

export const DOCUMENT_ID = ENTITY_ID;
export const DOCUMENT_PATH = `/documents/${DOCUMENT_ID}`;
export const TEAM_ID = "33333333-3333-4333-8333-333333333333";
export const PROJECT = {
  id: "22222222-2222-4222-8222-222222222222",
  name: "Fixture project",
  slug: "PRO-1",
  teams: [{ id: TEAM_ID, name: "Fixture team" }],
};
export const OTHER_PROJECT = {
  id: "44444444-4444-4444-8444-444444444444",
  name: "Other project",
  slug: "PRO-2",
};
export const TEAMMATE = {
  id: "user-2",
  email: "blake@example.test",
  firstName: "Blake",
  lastName: "Example",
  avatarUrl: null,
};
export const COLLABORATOR_NAMES = ["Casey Example", "Dana Example"];
export const PROJECT_OPTION = /^Fixture project/;
export const OTHER_PROJECT_OPTION = /^Other project/;

export function documentDetail(
  overrides: Partial<DocumentDetail> = {}
): DocumentDetail {
  return {
    ...createMockDocument({
      id: DOCUMENT_ID,
      slug: "PRD-7",
      title: "Checkout redesign",
      latestVersion: 4,
    }),
    version: {
      id: "version-4",
      documentId: DOCUMENT_ID,
      version: 4,
      content: "",
      createdById: "user-1",
      createdAt: new Date("2024-01-16T10:00:00Z"),
    },
    latestVersionContent: "",
    ...overrides,
  };
}

export function collaboratorsRoute(
  names: readonly string[] = COLLABORATOR_NAMES
): FixtureRoute {
  return {
    method: "GET",
    path: "/artifacts/collaborators",
    respond: () => collaboratorsResponse(names),
  };
}

export function collaboratorsResponse(
  names: readonly string[] = COLLABORATOR_NAMES
) {
  return {
    results: [
      {
        artifactId: DOCUMENT_ID,
        artifactType: CollaboratorArtifactType.Document,
        collaborators: {
          availability: BranchIdentityAvailability.Complete,
          people: names.map((displayName, index) => ({
            provider: BranchPersonProvider.ClosedLoop,
            id: `collaborator-${index}`,
            displayName,
          })),
          sources: Object.fromEntries(
            Object.values(DirectCollaboratorSource).map((source) => [
              source,
              BranchIdentityAvailability.Complete,
            ])
          ),
        },
      },
    ],
  };
}

export const pickerRoutes: FixtureRoute[] = [
  {
    method: "GET",
    path: "/projects",
    respond: () => [PROJECT, OTHER_PROJECT],
  },
  {
    method: "GET",
    path: `/teams/${TEAM_ID}/members`,
    respond: () => [{ user: TEAMMATE }],
  },
];

export function DocumentShellDetailsHarness({
  active = true,
  document,
}: Readonly<{ active?: boolean; document: DocumentDetail }>) {
  const metadata = useDocumentMetadata({ artifact: document });
  return (
    <DocumentShellDetails
      active={active}
      document={document}
      metadata={metadata}
    />
  );
}
