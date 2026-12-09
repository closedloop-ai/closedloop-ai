import { ArtifactType } from "@repo/api/src/types/artifact";
import { ARTIFACT_SLUG_PREFIXES } from "@repo/api/src/types/artifact-slug-prefixes";
import { DocumentType } from "@repo/api/src/types/document";
import { DOCUMENTS_INDEX_TYPES } from "@repo/app/documents/components/index/documents-universal-index-view";
import { isNavigableDocument } from "@repo/app/documents/lib/document-navigation";
import { STORY_ITEMS } from "@repo/app/shared/components/generic-artifact-surface/artifact-board/artifact-board-story-data";
import { STORY_PEOPLE } from "@repo/app/shared/storybook/story-people";
import { describe, expect, it } from "vitest";
import { documentsListFixture } from "../stories/surfaces-v2/fixtures/documents-list-fixtures";
import { issuesListFixture } from "../stories/surfaces-v2/fixtures/issues-list-fixtures";
import { myTasksDocumentsFixture } from "../stories/surfaces-v2/fixtures/my-tasks-fixtures";
import {
  projectDetailBoardPageFixture,
  projectsFixture,
} from "../stories/surfaces-v2/fixtures/projects-fixtures";

const DOCUMENT_KINDS: ReadonlySet<string> = new Set([
  ...DOCUMENTS_INDEX_TYPES,
  DocumentType.Feature,
]);

type AvatarPerson = { avatarUrl?: string | null } | null | undefined;

function avatarKinds(people: readonly AvatarPerson[]) {
  return {
    image: people.some((person) => Boolean(person?.avatarUrl)),
    initials: people.some((person) => person && !person.avatarUrl),
    unassigned: people.some((person) => !person),
  };
}

const EVERY_AVATAR_KIND = { image: true, initials: true, unassigned: true };

describe("board story fixtures hold only the kinds their board can show", () => {
  it("Documents: the Documents index's read types, PRDs, plans and docs", () => {
    const types = new Set(documentsListFixture.map((row) => row.type));
    expect(
      [...types].filter((type) => !DOCUMENTS_INDEX_TYPES.includes(type))
    ).toEqual([]);
    expect(types.size).toBeGreaterThan(1);
  });

  it("Issues: issues only", () => {
    expect(
      issuesListFixture.filter((row) => row.type !== DocumentType.Feature)
    ).toEqual([]);
  });

  it("My Tasks: navigable documents only, the rows its board keeps", () => {
    expect(
      myTasksDocumentsFixture.filter((row) => !isNavigableDocument(row))
    ).toEqual([]);
  });

  it("the shared Artifact Board: documents and issues, the Documents and Issues lists' types", () => {
    const prefixes = [...DOCUMENTS_INDEX_TYPES, DocumentType.Feature].map(
      (type) => `${ARTIFACT_SLUG_PREFIXES[type]}-`
    );
    expect(
      STORY_ITEMS.filter(
        (item) => !prefixes.some((prefix) => item.slug.startsWith(prefix))
      ).map((item) => item.title)
    ).toEqual([]);
  });

  it("Project Detail: document cards only, PRDs, plans, docs and issues", () => {
    const cards = projectDetailBoardPageFixture.lanes.flatMap(
      (lane) => lane.cards
    );
    expect(
      cards
        .filter(
          ({ artifact }) =>
            artifact.type !== ArtifactType.Document ||
            !DOCUMENT_KINDS.has(artifact.subtype ?? "")
        )
        .map(({ artifact }) => artifact.name)
    ).toEqual([]);
  });
});

describe("board story fixtures mix illustrated, initials and unassigned avatars", () => {
  it.each([
    ["Documents", documentsListFixture.map((row) => row.assignee)],
    ["Issues", issuesListFixture.map((row) => row.assignee)],
    ["Projects", projectsFixture.map((row) => row.assignee)],
    [
      "Project Detail",
      projectDetailBoardPageFixture.lanes.flatMap((lane) =>
        lane.cards.map(({ artifact }) => artifact.assignee)
      ),
    ],
    [
      "the shared Artifact Board",
      STORY_ITEMS.map(
        (item) =>
          Object.values(STORY_PEOPLE).find(
            (person) => person.name === item.fieldValues.owner
          ) ?? null
      ),
    ],
  ])("%s", (_board, people: readonly AvatarPerson[]) => {
    expect(avatarKinds(people)).toEqual(EVERY_AVATAR_KIND);
  });
});
