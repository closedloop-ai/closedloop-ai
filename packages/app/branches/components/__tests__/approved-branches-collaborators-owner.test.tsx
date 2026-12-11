import {
  BranchStatus,
  type BranchRow as WireBranchRow,
} from "@repo/api/src/types/branch";
import {
  BranchCollaboratorSource,
  BranchIdentityAvailability,
  type BranchPerson,
  BranchPersonProvider,
} from "@repo/api/src/types/branch-identity";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { adaptBranchRow } from "../../lib/branch-row-adapter";
import { renderApprovedBranchCell } from "../approved-branches-grid-adapter";

const OWNER_USER_ID = "01a1f649-0773-71b7-a7d4-0b454dfc6345";
const OWNER_GITHUB: BranchPerson = {
  provider: BranchPersonProvider.GitHub,
  id: "1001",
  userId: OWNER_USER_ID,
  login: "davetho",
  displayName: "Daveth Oakhurst",
};
const OWNER_CLOSEDLOOP: BranchPerson = {
  provider: BranchPersonProvider.ClosedLoop,
  id: OWNER_USER_ID,
  userId: OWNER_USER_ID,
  displayName: "Daveth Oakhurst",
};
const COLLABORATOR: BranchPerson = {
  provider: BranchPersonProvider.GitHub,
  id: "2002",
  login: "kaitoc",
  displayName: "Kaito Castellane",
};

function wireRow(people: BranchPerson[]): WireBranchRow {
  return {
    id: "repo%2Fowner::feature",
    branchName: "feature",
    baseBranch: "main",
    repoFullName: "owner/repo",
    owner: "Daveth Oakhurst",
    ownerIdentity: {
      availability: BranchIdentityAvailability.Complete,
      person: OWNER_GITHUB,
    },
    collaborators: {
      availability: BranchIdentityAvailability.Complete,
      people,
      sources: {
        [BranchCollaboratorSource.PullRequestAuthors]:
          BranchIdentityAvailability.Complete,
        [BranchCollaboratorSource.Pushes]: BranchIdentityAvailability.Complete,
        [BranchCollaboratorSource.PullRequestComments]:
          BranchIdentityAvailability.Complete,
        [BranchCollaboratorSource.BranchComments]:
          BranchIdentityAvailability.Complete,
        [BranchCollaboratorSource.SessionComments]:
          BranchIdentityAvailability.Complete,
      },
    },
    status: BranchStatus.Closed,
    prNumber: 1,
    prTitle: "A PR",
    prState: null,
    prUrl: null,
    multiPrWarning: false,
    checksStatus: null,
    checksPassed: null,
    checksTotal: null,
    reviewDecision: null,
    ahead: null,
    behind: null,
    additions: null,
    deletions: null,
    filesChanged: null,
    estimatedCostUsd: null,
    lastActivityAt: "2026-11-20T09:00:00.000Z",
    sessionIds: [],
  };
}

function renderCollaborators(people: BranchPerson[]) {
  return render(
    renderApprovedBranchCell(
      "collaborators",
      adaptBranchRow(wireRow(people)),
      new Map(),
      undefined,
      true
    )
  );
}

describe("Branches Collaborators column owner exclusion (ISS-14607)", () => {
  it("shows no collaborator when the owner is the only one", () => {
    renderCollaborators([OWNER_GITHUB]);

    expect(screen.queryByRole("img")).toBeNull();
  });

  it("keeps only the non-owner collaborator in a mixed cell", () => {
    renderCollaborators([OWNER_GITHUB, COLLABORATOR]);

    expect(
      screen.getByRole("img", { name: "Kaito Castellane" })
    ).toBeInTheDocument();
  });

  it("excludes the owner reported under their linked ClosedLoop identity", () => {
    renderCollaborators([OWNER_CLOSEDLOOP, COLLABORATOR]);

    expect(
      screen.getByRole("img", { name: "Kaito Castellane" })
    ).toBeInTheDocument();
  });
});
