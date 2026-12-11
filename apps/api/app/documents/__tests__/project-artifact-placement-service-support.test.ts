import { IssueStatus } from "@repo/api/src/types/document";
import {
  type ApiKey,
  ApiKeySource,
  ApproverRole,
  type DesktopSession,
  type Project,
  ProjectStatus,
  type TransactionClient,
  type User,
} from "@repo/database";
import { describe, expect, it } from "vitest";
import { mockDeep } from "vitest-mock-extended";
import {
  authorizePlacementDomain,
  type PlacementActor,
  parseReceiptSnapshot,
  viewerCanPlaceArtifacts,
} from "../project-artifact-placement-service-support";

const SOURCE_A = "00000000-0000-4000-8000-000000000001";
const SOURCE_B = "00000000-0000-4000-8000-000000000002";
const PARENT = "00000000-0000-4000-8000-000000000003";
const PROJECT = "00000000-0000-4000-8000-000000000004";

describe("parseReceiptSnapshot", () => {
  it.each([
    {
      label: "missing source",
      movedRootParents: [{ artifactId: SOURCE_A, sourceIds: [] }],
    },
    {
      label: "duplicate source",
      movedRootParents: [
        { artifactId: SOURCE_A, sourceIds: [] },
        { artifactId: SOURCE_A, sourceIds: [] },
      ],
    },
    {
      label: "unknown source",
      movedRootParents: [
        { artifactId: SOURCE_A, sourceIds: [] },
        { artifactId: PARENT, sourceIds: [] },
      ],
    },
    {
      label: "multiple parents",
      movedRootParents: [
        { artifactId: SOURCE_A, sourceIds: [PARENT, PROJECT] },
        { artifactId: SOURCE_B, sourceIds: [] },
      ],
    },
  ])("rejects a current snapshot with $label", ({ movedRootParents }) => {
    expect(
      parseReceiptSnapshot({ version: 2, rankRows: rows(), movedRootParents }, [
        SOURCE_A,
        SOURCE_B,
      ])
    ).toBeNull();
  });

  it("rejects a legacy snapshot without one row for every moved source", () => {
    expect(
      parseReceiptSnapshot(rows().slice(0, 1), [SOURCE_A, SOURCE_B])
    ).toBeNull();
  });

  it("accepts an exact current parent snapshot", () => {
    expect(
      parseReceiptSnapshot(
        {
          version: 2,
          rankRows: rows(),
          movedRootParents: [
            { artifactId: SOURCE_A, sourceIds: [PARENT] },
            { artifactId: SOURCE_B, sourceIds: [] },
          ],
        },
        [SOURCE_A, SOURCE_B]
      )
    ).not.toBeNull();
  });

  it("keeps root field snapshots only when every moved root is represented", () => {
    const snapshot = {
      version: 2,
      rankRows: rows(),
      movedRootParents: [
        { artifactId: SOURCE_A, sourceIds: [PARENT] },
        { artifactId: SOURCE_B, sourceIds: [] },
      ],
      rootFields: [SOURCE_A, SOURCE_B].map((artifactId) => ({
        artifactId,
        status: IssueStatus.Todo,
        assigneeId: null,
        priority: null,
        tagIds: [],
      })),
    };

    expect(
      parseReceiptSnapshot(snapshot, [SOURCE_A, SOURCE_B])?.rootFields
    ).toEqual(snapshot.rootFields);
    expect(
      parseReceiptSnapshot(
        { ...snapshot, rootFields: snapshot.rootFields.slice(0, 1) },
        [SOURCE_A, SOURCE_B]
      )
    ).toBeNull();
  });
});

function rows() {
  return [SOURCE_A, SOURCE_B].map((artifactId, index) => ({
    artifactId,
    projectId: PROJECT,
    parentId: index === 0 ? PARENT : null,
    sortOrder: index * 1024,
  }));
}

const ORGANIZATION = "00000000-0000-4000-8000-0000000000aa";
const OTHER_PROJECT = "00000000-0000-4000-8000-000000000005";
const USER = "00000000-0000-4000-8000-0000000000bb";

function placementClient(credentialFound: boolean) {
  const client = mockDeep<TransactionClient>();
  client.apiKey.findFirst.mockResolvedValue(
    credentialFound ? apiKeyRow() : null
  );
  client.desktopSession.findFirst.mockResolvedValue(
    credentialFound ? desktopSessionRow() : null
  );
  client.project.findMany.mockResolvedValue([projectRow()]);
  client.user.findFirst.mockResolvedValue(userRow());
  return client;
}

describe("placement permission is the caller's, whichever project is asked about", () => {
  const actors: [string, PlacementActor, boolean, boolean][] = [
    ["a browser session", { userId: USER, authMethod: "session" }, false, true],
    [
      "a live Desktop session",
      { userId: USER, authMethod: "desktop_session", desktopSessionId: "d1" },
      true,
      true,
    ],
    [
      "an expired or revoked Desktop session",
      { userId: USER, authMethod: "desktop_session", desktopSessionId: "d1" },
      false,
      false,
    ],
    [
      "an API key with the write scope",
      { userId: USER, authMethod: "api_key", apiKeyId: "k1" },
      true,
      true,
    ],
    [
      "an API key without the write scope",
      { userId: USER, authMethod: "api_key", apiKeyId: "k1" },
      false,
      false,
    ],
  ];

  it.each(actors)(
    "%s: two projects answer alike, and the list's answer is the placement read's",
    async (_label, actor, credentialFound, expected) => {
      const client = placementClient(credentialFound);
      const asked = async (projectId: string) =>
        (
          await authorizePlacementDomain(
            client,
            ORGANIZATION,
            [projectId],
            actor,
            false
          )
        ).canWrite;

      expect(await asked(PROJECT)).toBe(expected);
      expect(await asked(OTHER_PROJECT)).toBe(expected);
      expect(await viewerCanPlaceArtifacts(client, ORGANIZATION, actor)).toBe(
        expected
      );
    }
  );

  it("costs a browser session no credential lookup, and a key or Desktop session one", async () => {
    const session = placementClient(true);
    await viewerCanPlaceArtifacts(session, ORGANIZATION, {
      userId: USER,
      authMethod: "session",
    });
    expect(session.apiKey.findFirst).not.toHaveBeenCalled();
    expect(session.desktopSession.findFirst).not.toHaveBeenCalled();
    expect(session.project.findMany).not.toHaveBeenCalled();

    const desktop = placementClient(true);
    await viewerCanPlaceArtifacts(desktop, ORGANIZATION, {
      userId: USER,
      authMethod: "desktop_session",
      desktopSessionId: "d1",
    });
    expect(desktop.desktopSession.findFirst).toHaveBeenCalledTimes(1);
    expect(desktop.project.findMany).not.toHaveBeenCalled();
  });
});

const CREATED_AT = new Date("2026-11-13T00:00:00.000Z");

function apiKeyRow(): ApiKey {
  return {
    id: "credential",
    organizationId: ORGANIZATION,
    userId: USER,
    name: "key",
    scopes: [],
    keyHash: "hash",
    keyPrefix: "sk_live_",
    expiresAt: null,
    lastUsedAt: null,
    createdAt: CREATED_AT,
    revokedAt: null,
    source: ApiKeySource.USER_CREATED,
    gatewayId: null,
    boundPublicKey: null,
  };
}

function desktopSessionRow(): DesktopSession {
  return {
    id: "credential",
    userId: USER,
    organizationId: ORGANIZATION,
    gatewayId: "gateway",
    boundPublicKey: "public-key",
    metadata: {},
    createdAt: CREATED_AT,
    lastUsedAt: null,
    revokedAt: null,
    expiresAt: CREATED_AT,
    updatedAt: CREATED_AT,
  };
}

function projectRow(): Project {
  return {
    id: PROJECT,
    organizationId: ORGANIZATION,
    name: "Project",
    description: null,
    priority: null,
    status: ProjectStatus.IN_PROGRESS,
    assigneeId: null,
    createdById: USER,
    slug: null,
    targetDate: null,
    codebaseSummary: null,
    lastIndexedAt: null,
    settings: {},
    sortOrder: null,
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
  };
}

function userRow(): User {
  return {
    id: USER,
    clerkId: "clerk_user",
    organizationId: ORGANIZATION,
    active: true,
    email: "user@example.com",
    role: ApproverRole.ENGINEER,
    firstName: null,
    lastName: null,
    avatarUrl: null,
    phoneNumber: null,
    linearId: null,
    slackId: null,
    githubUsername: null,
    onboardingChecklistDismissedAt: null,
    clerkUpdatedAt: null,
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
  };
}
