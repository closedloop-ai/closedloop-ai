import { describe, expect, it } from "vitest";
import {
  ARTIFACT_COLLABORATOR_BATCH_TOO_LARGE,
  ARTIFACT_COLLABORATOR_COMMENT_COUNT_FIELD,
  artifactCollaboratorBatchQuerySchema,
  CollaboratorArtifactType,
  DirectCollaboratorSource,
  normalizeArtifactCollaboratorBatchResponse,
  unavailableArtifactCollaboratorBatchResponse,
  unavailableArtifactCollaborators,
} from "../artifact-collaborators";
import {
  BranchIdentityAvailability,
  BranchPersonProvider,
} from "../branch-identity";
import { GitHubActorType } from "../github-actor";

const ID_A = "55555555-5555-4555-8555-555555555551";
const ID_B = "55555555-5555-4555-8555-555555555552";
const { Complete, Incomplete, Unavailable } = BranchIdentityAvailability;
const DUPLICATE_OR_MISMATCH = /Invalid collaborator batch identity/;

const directComplete = {
  [DirectCollaboratorSource.Creator]: Complete,
  [DirectCollaboratorSource.Interactions]: Complete,
  [DirectCollaboratorSource.Comments]: Complete,
};

function normalizeOne(
  artifactType: CollaboratorArtifactType,
  entry: Record<string, unknown>
) {
  const [result] = normalizeArtifactCollaboratorBatchResponse(
    { results: [{ artifactId: ID_A, artifactType, ...entry }] },
    artifactType
  ).results;
  return result;
}

describe("normalizeArtifactCollaboratorBatchResponse commentCount", () => {
  it.each([
    CollaboratorArtifactType.Session,
    CollaboratorArtifactType.Branch,
    CollaboratorArtifactType.Document,
  ])("keeps commentCount for %s, including 0", (type) => {
    expect(
      normalizeOne(type, { commentCount: 0, collaborators: {} })?.commentCount
    ).toBe(0);
    expect(
      normalizeOne(type, { commentCount: 4, collaborators: {} })?.commentCount
    ).toBe(4);
  });

  it("omits commentCount when absent", () => {
    const result = normalizeOne(CollaboratorArtifactType.Session, {
      collaborators: {},
    });
    expect(result && "commentCount" in result).toBe(false);
  });
});

describe("normalizeArtifactCollaboratorBatchResponse identity", () => {
  it("throws on a type mismatch", () => {
    expect(() =>
      normalizeArtifactCollaboratorBatchResponse(
        {
          results: [
            {
              artifactId: ID_A,
              artifactType: CollaboratorArtifactType.Branch,
              collaborators: {},
            },
          ],
        },
        CollaboratorArtifactType.Session
      )
    ).toThrow(DUPLICATE_OR_MISMATCH);
  });

  it("throws on a duplicate id", () => {
    const entry = {
      artifactId: ID_A,
      artifactType: CollaboratorArtifactType.Document,
      collaborators: {},
    };
    expect(() =>
      normalizeArtifactCollaboratorBatchResponse(
        { results: [entry, entry] },
        CollaboratorArtifactType.Document
      )
    ).toThrow(DUPLICATE_OR_MISMATCH);
  });

  it("marks a malformed source value Incomplete and a missing one Unavailable", () => {
    const result = normalizeOne(CollaboratorArtifactType.Document, {
      collaborators: {
        availability: Complete,
        people: [],
        sources: {
          [DirectCollaboratorSource.Creator]: "bogus",
          [DirectCollaboratorSource.Comments]: Complete,
        },
      },
    });
    expect(result?.collaborators.sources).toEqual({
      [DirectCollaboratorSource.Creator]: Incomplete,
      [DirectCollaboratorSource.Interactions]: Unavailable,
      [DirectCollaboratorSource.Comments]: Complete,
    });
  });

  it("an unknown source key forces Incomplete", () => {
    const result = normalizeOne(CollaboratorArtifactType.Document, {
      collaborators: {
        availability: Complete,
        people: [],
        sources: { ...directComplete, extra: Complete },
      },
    });
    expect(result?.collaborators.availability).toBe(Incomplete);
  });
});

describe("normalizeArtifactCollaboratorBatchResponse availability", () => {
  it("no people and no sources is Unavailable even when stated complete", () => {
    const result = normalizeOne(CollaboratorArtifactType.Session, {
      collaborators: { availability: Complete },
    });
    expect(result?.collaborators.availability).toBe(Unavailable);
    expect(result?.collaborators.people).toEqual([]);
  });

  it("sources without people is Incomplete", () => {
    const result = normalizeOne(CollaboratorArtifactType.Document, {
      collaborators: { availability: Complete, sources: directComplete },
    });
    expect(result?.collaborators.availability).toBe(Incomplete);
  });

  it("stated Unavailable with a person becomes Incomplete", () => {
    const result = normalizeOne(CollaboratorArtifactType.Document, {
      collaborators: {
        availability: Unavailable,
        sources: directComplete,
        people: [{ provider: BranchPersonProvider.ClosedLoop, id: "u1" }],
      },
    });
    expect(result?.collaborators.availability).toBe(Incomplete);
    expect(result?.collaborators.people).toHaveLength(1);
  });

  it("stated Unavailable with no people stays Unavailable", () => {
    const result = normalizeOne(CollaboratorArtifactType.Document, {
      collaborators: {
        availability: Unavailable,
        sources: directComplete,
        people: [],
      },
    });
    expect(result?.collaborators.availability).toBe(Unavailable);
  });

  it("stated Complete with complete sources and a person stays Complete", () => {
    const result = normalizeOne(CollaboratorArtifactType.Document, {
      collaborators: {
        availability: Complete,
        sources: directComplete,
        people: [{ provider: BranchPersonProvider.ClosedLoop, id: "u1" }],
      },
    });
    expect(result?.collaborators.availability).toBe(Complete);
  });
});

describe("normalizeArtifactCollaboratorBatchResponse people", () => {
  it("keeps every present optional field and the actor type", () => {
    const result = normalizeOne(CollaboratorArtifactType.Document, {
      collaborators: {
        availability: Complete,
        sources: directComplete,
        people: [
          {
            provider: BranchPersonProvider.GitHub,
            id: "1",
            userId: "u1",
            login: "octo",
            displayName: "Octo",
            avatarUrl: "https://a",
            profileUrl: "https://p",
            actorType: GitHubActorType.User,
          },
        ],
      },
    });
    expect(result?.collaborators.people).toEqual([
      {
        provider: BranchPersonProvider.GitHub,
        id: "1",
        userId: "u1",
        login: "octo",
        displayName: "Octo",
        avatarUrl: "https://a",
        profileUrl: "https://p",
        actorType: GitHubActorType.User,
      },
    ]);
    expect(result?.collaborators.availability).toBe(Complete);
  });

  it("drops null and empty optional fields", () => {
    const result = normalizeOne(CollaboratorArtifactType.Document, {
      collaborators: {
        availability: Complete,
        sources: directComplete,
        people: [
          {
            provider: BranchPersonProvider.ClosedLoop,
            id: "1",
            userId: null,
            login: "",
            displayName: null,
            avatarUrl: null,
            profileUrl: null,
          },
        ],
      },
    });
    expect(result?.collaborators.people).toEqual([
      { provider: BranchPersonProvider.ClosedLoop, id: "1" },
    ]);
  });

  it("a malformed person makes the result Incomplete and is dropped", () => {
    const result = normalizeOne(CollaboratorArtifactType.Document, {
      collaborators: {
        availability: Complete,
        sources: directComplete,
        people: [{ provider: "nope", id: "" }],
      },
    });
    expect(result?.collaborators.people).toEqual([]);
    expect(result?.collaborators.availability).toBe(Incomplete);
  });

  it("an unrecognized actor type is unclassified and dropped", () => {
    const result = normalizeOne(CollaboratorArtifactType.Document, {
      collaborators: {
        availability: Complete,
        sources: directComplete,
        people: [
          {
            provider: BranchPersonProvider.GitHub,
            id: "1",
            actorType: "Alien",
          },
        ],
      },
    });
    expect(result?.collaborators.people).toEqual([]);
    expect(result?.collaborators.availability).toBe(Incomplete);
  });
});

describe("unavailableArtifactCollaboratorBatchResponse", () => {
  it.each([
    CollaboratorArtifactType.Branch,
    CollaboratorArtifactType.Document,
    CollaboratorArtifactType.Deployment,
  ])("dedupes ids and uses the %s fallback", (type) => {
    const response = unavailableArtifactCollaboratorBatchResponse(type, [
      ID_A,
      ID_B,
      ID_A,
    ]);
    expect(response.results.map((r) => r.artifactId)).toEqual([ID_A, ID_B]);
    for (const entry of response.results) {
      expect(entry.artifactType).toBe(type);
      expect(entry.collaborators).toEqual(
        unavailableArtifactCollaborators(type)
      );
    }
  });

  it("returns no entries for no ids", () => {
    expect(
      unavailableArtifactCollaboratorBatchResponse(
        CollaboratorArtifactType.Branch,
        []
      ).results
    ).toEqual([]);
  });
});

describe("artifact collaborator mutant guards", () => {
  it("pins the wire constants", () => {
    expect(ARTIFACT_COLLABORATOR_COMMENT_COUNT_FIELD).toBe("commentCount");
    expect(ARTIFACT_COLLABORATOR_BATCH_TOO_LARGE).toBe(
      "collaborator_batch_too_large"
    );
  });

  it("accepts a single id string and the commentCount field", () => {
    expect(
      artifactCollaboratorBatchQuerySchema.parse({
        artifactType: CollaboratorArtifactType.Branch,
        artifactIds: ID_A,
        fields: ARTIFACT_COLLABORATOR_COMMENT_COUNT_FIELD,
      })
    ).toEqual({
      artifactType: CollaboratorArtifactType.Branch,
      artifactIds: [ID_A],
      fields: ARTIFACT_COLLABORATOR_COMMENT_COUNT_FIELD,
    });
  });

  it.each([CollaboratorArtifactType.Branch, CollaboratorArtifactType.Document])(
    "omits an absent commentCount for %s",
    (type) => {
      const result = normalizeOne(type, { collaborators: {} });
      expect(result && "commentCount" in result).toBe(false);
    }
  );

  it("rejects malformed sources and people on the wire", () => {
    expect(() =>
      normalizeOne(CollaboratorArtifactType.Document, {
        collaborators: { sources: "x" },
      })
    ).toThrow();
    expect(() =>
      normalizeOne(CollaboratorArtifactType.Document, {
        collaborators: { people: "x" },
      })
    ).toThrow();
  });

  it("stated Incomplete stays Incomplete over complete evidence", () => {
    const result = normalizeOne(CollaboratorArtifactType.Document, {
      collaborators: {
        availability: Incomplete,
        sources: directComplete,
        people: [{ provider: BranchPersonProvider.ClosedLoop, id: "u1" }],
      },
    });
    expect(result?.collaborators.availability).toBe(Incomplete);
  });

  it("the direct fallback has no people and every source unavailable", () => {
    expect(
      unavailableArtifactCollaborators(CollaboratorArtifactType.Document)
    ).toEqual({
      availability: Unavailable,
      people: [],
      sources: {
        [DirectCollaboratorSource.Creator]: Unavailable,
        [DirectCollaboratorSource.Interactions]: Unavailable,
        [DirectCollaboratorSource.Comments]: Unavailable,
      },
    });
  });
});
