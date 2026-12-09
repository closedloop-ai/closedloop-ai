import {
  BranchIdentityAvailability,
  BranchPersonProvider,
} from "@repo/api/src/types/branch-identity";
import { describe, expect, it } from "vitest";
import { collaboratorPeopleFromSource } from "../collaborators";

const SHARED_NAME = "Alex Smith";

describe("collaboratorPeopleFromSource", () => {
  it("keeps two people who share a display name as two, keyed by identity", () => {
    const people = collaboratorPeopleFromSource({
      availability: BranchIdentityAvailability.Complete,
      people: [
        {
          provider: BranchPersonProvider.ClosedLoop,
          id: "user-1",
          displayName: SHARED_NAME,
        },
        {
          provider: BranchPersonProvider.GitHub,
          id: "gh-2",
          displayName: SHARED_NAME,
        },
      ],
      sources: {},
    });

    expect(people).toEqual([
      { key: `${BranchPersonProvider.ClosedLoop}:user-1`, name: SHARED_NAME },
      { key: `${BranchPersonProvider.GitHub}:gh-2`, name: SHARED_NAME },
    ]);
  });

  it("names a person by display name, then login, then id, and carries a photo only when served", () => {
    const people = collaboratorPeopleFromSource({
      availability: BranchIdentityAvailability.Complete,
      people: [
        {
          provider: BranchPersonProvider.GitHub,
          id: "gh-1",
          login: "octo-fixture",
          avatarUrl: "https://img.example.test/octo.png",
        },
        { provider: BranchPersonProvider.GitHub, id: "gh-2" },
      ],
      sources: {},
    });

    expect(people).toStrictEqual([
      {
        key: `${BranchPersonProvider.GitHub}:gh-1`,
        name: "octo-fixture",
        avatarUrl: "https://img.example.test/octo.png",
      },
      { key: `${BranchPersonProvider.GitHub}:gh-2`, name: "gh-2" },
    ]);
  });
});
