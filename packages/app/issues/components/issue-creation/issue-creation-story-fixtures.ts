// gardener-support: test and story data, not shipped
import {
  DocumentType,
  type DocumentWithProject,
  IssueStatus,
} from "@repo/api/src/types/document";
import type { ProjectWithDetails } from "@repo/api/src/types/project";
import type { TeamRepository, TeamWithCounts } from "@repo/api/src/types/teams";
import { ApproverRole, type User } from "@repo/api/src/types/user";
import {
  type ArtifactCreationField,
  CreationFieldPlacement,
} from "@repo/app/shared/components/artifact-creation/artifact-creation-schema";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import {
  createMockDocument,
  makeFeatureArtifact,
} from "@repo/app/shared/test-fixtures/documents";
import { makeProject } from "@repo/app/shared/test-fixtures/project";
import { IssueCreationFieldId } from "./issue-creation-fields";

const CREATED_AT = new Date("2026-10-12T09:00:00.000Z");

export const IssueCreationOutcome = {
  Succeed: "succeed",
  Fail: "fail",
  Pending: "pending",
  Forbidden: "forbidden",
} as const;
export type IssueCreationOutcome =
  (typeof IssueCreationOutcome)[keyof typeof IssueCreationOutcome];

const ISSUE_CREATION_FIXTURE_FORBIDDEN = "Forbidden";

function team(id: string, name: string): TeamWithCounts {
  return {
    createdAt: CREATED_AT,
    id,
    memberCount: 4,
    name,
    organizationId: "org_test",
    projectCount: 2,
    slug: id,
    updatedAt: CREATED_AT,
  };
}

export const ISSUE_CREATION_TEAMS = [
  team("team-product", "Product"),
  team("team-platform", "Platform"),
];

function project(
  id: string,
  name: string,
  owner: TeamWithCounts
): ProjectWithDetails {
  return makeProject({
    id,
    name,
    teams: [{ id: owner.id, name: owner.name }],
  });
}

const [PRODUCT, PLATFORM] = ISSUE_CREATION_TEAMS as [
  TeamWithCounts,
  TeamWithCounts,
];

export const ISSUE_CREATION_PROJECTS = [
  project("project-documents-issues", "Documents & Issues", PRODUCT),
  project("project-artifact-foundations", "Artifact foundations", PRODUCT),
  project("project-platform", "Platform", PLATFORM),
];

function person(id: string, firstName: string, lastName: string): User {
  return {
    active: true,
    avatarUrl: null,
    clerkId: `clerk-${id}`,
    createdAt: CREATED_AT,
    email: `${firstName.toLowerCase()}@example.com`,
    firstName,
    githubUsername: null,
    id,
    lastName,
    linearId: null,
    organizationId: "org_test",
    phoneNumber: null,
    role: ApproverRole.Engineer,
    slackId: null,
    updatedAt: CREATED_AT,
  };
}

export const ISSUE_CREATION_CREATOR = person(
  "user-ottilie",
  "Ottilie",
  "Eastwick"
);

export const ISSUE_CREATION_PEOPLE = [
  ISSUE_CREATION_CREATOR,
  person("user-pascoe", "Pascoe", "Birchall"),
  person("user-sam", "Sam", "Chen"),
  person("user-jordan", "Jordan", "Lee"),
];

export const ISSUE_CREATION_REPOSITORIES: TeamRepository[] = [
  {
    createdAt: CREATED_AT,
    id: "team-repo-symphony",
    installationRepositoryId: "repo-symphony",
    isDefaultSelected: true,
    isPrimary: true,
    repository: {
      fullName: "closedloop-ai/closedloop-ai",
      githubRepoId: "github-symphony",
      id: "repo-symphony",
      installationId: "installation-test",
      name: "closedloop-ai",
      owner: "closedloop-ai",
      private: true,
    },
    teamId: PRODUCT.id,
    updatedAt: CREATED_AT,
  },
];

const LINKABLE: DocumentWithProject[] = [
  createMockDocument({
    id: "doc-prd-798",
    title: "Documents list",
    type: DocumentType.Prd,
  }),
];

export const ISSUE_CREATION_CREATED = makeFeatureArtifact({
  id: "issue-created",
  slug: "ISS-6200",
  status: IssueStatus.Backlog,
  title: "Created issue",
});

export function issueCreationRoutes(
  outcome: IssueCreationOutcome = IssueCreationOutcome.Succeed
): FixtureRoute[] {
  return [
    { method: "GET", path: "/teams", respond: () => ISSUE_CREATION_TEAMS },
    {
      method: "GET",
      path: "/teams/*",
      respond: ({ pathname }) =>
        pathname === `/teams/${PRODUCT.id}/repositories`
          ? ISSUE_CREATION_REPOSITORIES
          : [],
    },
    {
      method: "GET",
      path: "/projects",
      respond: () => ISSUE_CREATION_PROJECTS,
    },
    { method: "GET", path: "/users", respond: () => ISSUE_CREATION_PEOPLE },
    { method: "GET", path: "/me", respond: () => ISSUE_CREATION_CREATOR },
    { method: "GET", path: "/documents", respond: () => LINKABLE },
    createIssueRoute(outcome),
    {
      method: "POST",
      path: "/artifact-links",
      respond: () => ({ id: "link-created" }),
    },
  ];
}

function createIssueRoute(outcome: IssueCreationOutcome): FixtureRoute {
  if (outcome === IssueCreationOutcome.Pending) {
    return {
      method: "POST",
      path: "/documents",
      respond: () => new Promise(() => undefined),
    };
  }
  if (outcome === IssueCreationOutcome.Fail) {
    return {
      method: "POST",
      path: "/documents",
      respond: () => null,
      status: 503,
    };
  }
  if (outcome === IssueCreationOutcome.Forbidden) {
    return {
      error: ISSUE_CREATION_FIXTURE_FORBIDDEN,
      method: "POST",
      path: "/documents",
      respond: () => null,
      status: 403,
    };
  }
  return {
    method: "POST",
    path: "/documents",
    respond: ({ body }) => ({
      ...ISSUE_CREATION_CREATED,
      ...(isRecordWithTitle(body) ? { title: body.title } : {}),
    }),
  };
}

function isRecordWithTitle(value: unknown): value is { title: string } {
  return (
    typeof value === "object" &&
    value !== null &&
    "title" in value &&
    typeof value.title === "string"
  );
}

export const ISSUE_PLANNING_FIELDS: readonly ArtifactCreationField[] = [
  {
    id: IssueCreationFieldId.DependencyNotes,
    kind: "text",
    label: "Dependency notes",
    placement: CreationFieldPlacement.Overflow,
    placeholder: "Describe blockers or linked dependencies",
  },
];
