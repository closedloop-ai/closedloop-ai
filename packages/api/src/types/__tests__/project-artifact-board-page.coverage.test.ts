import { describe, expect, it } from "vitest";
import { ArtifactType } from "../artifact";
import { ArtifactDateField } from "../artifact-date-filter";
import { Priority } from "../common";
import { IssueStatus } from "../document";
import {
  PROJECT_ARTIFACT_BOARD_INVALID_CURSOR_MESSAGE,
  PROJECT_ARTIFACT_BOARD_PAGE_DEFAULT_SIZE,
  PROJECT_ARTIFACT_BOARD_PAGE_MAX_SIZE,
  PROJECT_ARTIFACT_BOARD_UNASSIGNED_FILTER,
  ProjectArtifactBoardFilterParam,
  ProjectArtifactBoardGroup,
  ProjectArtifactBoardKind,
  type ProjectArtifactBoardPageQuery,
  ProjectArtifactBoardSort,
  ProjectArtifactBoardSortDirection,
  ProjectArtifactBoardStatusMatch,
  projectArtifactBoardKindStatusParam,
  projectArtifactBoardPagePath,
  projectArtifactBoardPageQueryValidator,
  projectArtifactBoardPageResponseValidator,
} from "../project-artifact-board-page";

const UUID = "00000000-0000-4000-8000-000000000001";
const REVISION = "a".repeat(64);

function query(
  overrides: Partial<ProjectArtifactBoardPageQuery> = {}
): ProjectArtifactBoardPageQuery {
  return {
    groupBy: ProjectArtifactBoardGroup.Status,
    pageSize: 40,
    ...overrides,
  };
}

function paramsOf(path: string) {
  return new URL(path, "http://x").searchParams;
}

describe("projectArtifactBoardPagePath", () => {
  it("builds the minimal path", () => {
    expect(projectArtifactBoardPagePath("p1", query())).toBe(
      "/projects/p1/artifacts/board?groupBy=status&pageSize=40"
    );
  });

  it("adds the cursor when present", () => {
    expect(
      paramsOf(projectArtifactBoardPagePath("p", query({ cursor: "c" }))).get(
        "cursor"
      )
    ).toBe("c");
  });

  it("omits sort for StackRank", () => {
    const p = paramsOf(
      projectArtifactBoardPagePath(
        "p",
        query({
          sortBy: ProjectArtifactBoardSort.StackRank,
          sortDir: ProjectArtifactBoardSortDirection.Desc,
        })
      )
    );
    expect(p.has("sortBy")).toBe(false);
    expect(p.has("sortDir")).toBe(false);
  });

  it("defaults sortDir to asc and keeps an explicit desc", () => {
    const asc = paramsOf(
      projectArtifactBoardPagePath(
        "p",
        query({ sortBy: ProjectArtifactBoardSort.Title })
      )
    );
    expect(asc.get("sortBy")).toBe(ProjectArtifactBoardSort.Title);
    expect(asc.get("sortDir")).toBe(ProjectArtifactBoardSortDirection.Asc);
    const desc = paramsOf(
      projectArtifactBoardPagePath(
        "p",
        query({
          sortBy: ProjectArtifactBoardSort.Title,
          sortDir: ProjectArtifactBoardSortDirection.Desc,
        })
      )
    );
    expect(desc.get("sortDir")).toBe(ProjectArtifactBoardSortDirection.Desc);
  });

  it("empty filters add nothing", () => {
    expect(projectArtifactBoardPagePath("p", query({ filters: {} }))).toBe(
      projectArtifactBoardPagePath("p", query())
    );
  });

  it("whitespace search and slugOrTitle are dropped, false booleans add nothing", () => {
    const p = paramsOf(
      projectArtifactBoardPagePath(
        "p",
        query({
          filters: {
            search: "   ",
            slugOrTitle: "  ",
            favoritesOnly: false,
            hideCompletedItems: false,
            mineOnly: false,
          },
        })
      )
    );
    expect([...p.keys()]).toEqual(["groupBy", "pageSize"]);
  });

  it("encodes every filter", () => {
    const from = new Date("2026-01-01T00:00:00.000Z");
    const to = new Date("2026-02-01T00:00:00.000Z");
    const p = paramsOf(
      projectArtifactBoardPagePath(
        "p",
        query({
          filters: {
            assigneeIds: ["u1", "u2"],
            priorities: [Priority.High],
            statuses: [IssueStatus.Done],
            tagIds: ["t1"],
            search: "  hello ",
            anyKindPriorities: [Priority.High],
            anyKindTagIds: ["t2"],
            kinds: [ProjectArtifactBoardKind.Issue],
            kindStatuses: [
              {
                kind: ProjectArtifactBoardKind.Issue,
                match: ProjectArtifactBoardStatusMatch.Only,
                statuses: ["TODO", "DONE"],
              },
            ],
            mineOnly: true,
            slugOrTitle: " ISS ",
            parentIds: ["par"],
            relatedSessionIds: ["s1"],
            customFieldValues: [{ fieldId: "f", labels: ["a", "b"] }],
            customFieldRanges: [
              { fieldId: "r1", min: 1, max: 5 },
              { fieldId: "r2" },
            ],
            favoritesOnly: true,
            hideCompletedItems: true,
            dateWindow: { field: ArtifactDateField.CreatedAt, from, to },
          },
        })
      )
    );
    const P = ProjectArtifactBoardFilterParam;
    expect(p.getAll(P.AssigneeId)).toEqual(["u1", "u2"]);
    expect(p.getAll(P.Priority)).toEqual([Priority.High]);
    expect(p.getAll(P.Status)).toEqual(["DONE"]);
    expect(p.getAll(P.TagId)).toEqual(["t1"]);
    expect(p.get(P.Search)).toBe("hello");
    expect(p.getAll(P.AnyKindPriority)).toEqual([Priority.High]);
    expect(p.getAll(P.AnyKindTagId)).toEqual(["t2"]);
    expect(p.getAll(P.Kind)).toEqual([ProjectArtifactBoardKind.Issue]);
    expect(p.getAll(P.KindStatus)).toEqual([
      "",
      "Issue:only",
      "Issue:only:TODO",
      "Issue:only:DONE",
    ]);
    expect(p.get(P.MineOnly)).toBe("true");
    expect(p.get(P.SlugOrTitle)).toBe("ISS");
    expect(p.getAll(P.ParentId)).toEqual(["par"]);
    expect(p.getAll(P.RelatedSessionId)).toEqual(["s1"]);
    expect(p.getAll(P.CustomFieldValue)).toEqual(["f:a", "f:b"]);
    expect(p.getAll(P.CustomFieldRange)).toEqual(["r1:1:5", "r2::"]);
    expect(p.get(P.FavoritesOnly)).toBe("true");
    expect(p.get(P.HideCompletedItems)).toBe("true");
    expect(p.get(P.DateField)).toBe(ArtifactDateField.CreatedAt);
    expect(p.get(P.DateFrom)).toBe(from.toISOString());
    expect(p.get(P.DateTo)).toBe(to.toISOString());
  });

  it("an empty kindStatuses list still sends the active marker", () => {
    const p = paramsOf(
      projectArtifactBoardPagePath(
        "p",
        query({ filters: { kindStatuses: [] } })
      )
    );
    expect(p.getAll(ProjectArtifactBoardFilterParam.KindStatus)).toEqual([""]);
  });

  it("a range with min 0 keeps the 0", () => {
    const p = paramsOf(
      projectArtifactBoardPagePath(
        "p",
        query({
          filters: { customFieldRanges: [{ fieldId: "r", min: 0, max: 0 }] },
        })
      )
    );
    expect(p.get(ProjectArtifactBoardFilterParam.CustomFieldRange)).toBe(
      "r:0:0"
    );
  });
});

describe("projectArtifactBoardKindStatusParam", () => {
  it("formats with and without a status", () => {
    expect(
      projectArtifactBoardKindStatusParam(
        ProjectArtifactBoardKind.Branch,
        ProjectArtifactBoardStatusMatch.Except,
        null
      )
    ).toBe("Branch:except");
    expect(
      projectArtifactBoardKindStatusParam(
        ProjectArtifactBoardKind.Branch,
        ProjectArtifactBoardStatusMatch.Except,
        ""
      )
    ).toBe("Branch:except:");
  });
});

describe("projectArtifactBoardPageQueryValidator", () => {
  it("defaults and coerces pageSize", () => {
    expect(
      projectArtifactBoardPageQueryValidator.parse({
        groupBy: ProjectArtifactBoardGroup.None,
      }).pageSize
    ).toBe(PROJECT_ARTIFACT_BOARD_PAGE_DEFAULT_SIZE);
    expect(
      projectArtifactBoardPageQueryValidator.parse({
        groupBy: ProjectArtifactBoardGroup.None,
        pageSize: String(PROJECT_ARTIFACT_BOARD_PAGE_MAX_SIZE),
      }).pageSize
    ).toBe(PROJECT_ARTIFACT_BOARD_PAGE_MAX_SIZE);
  });

  it.each([
    ["pageSize", PROJECT_ARTIFACT_BOARD_PAGE_MAX_SIZE + 1],
    ["pageSize", 0],
    ["cursor", ""],
    ["cursor", "x".repeat(16_385)],
    ["sortBy", "nope"],
    ["extra", 1],
  ])("rejects %s=%s", (key, value) => {
    const result = projectArtifactBoardPageQueryValidator.safeParse({
      groupBy: ProjectArtifactBoardGroup.None,
      [key]: value,
    });
    expect(result.success).toBe(false);
    const issue = result.error?.issues[0];
    const where = issue?.path.length ? issue.path : unrecognizedKeys(issue);
    expect(where).toEqual([key]);
  });
});

describe("projectArtifactBoardPageResponseValidator", () => {
  const artifact = {
    assignee: null,
    assigneeId: null,
    createdAt: "2026-01-01T00:00:00Z",
    createdById: null,
    dueDate: null,
    externalUrl: null,
    id: UUID,
    name: "n",
    organizationId: UUID,
    priority: null,
    projectId: null,
    slug: null,
    sortOrder: null,
    status: "TODO",
    subtype: null,
    type: ArtifactType.Document,
    updatedAt: "2026-01-01T00:00:00Z",
  };
  const response = {
    lanes: [
      {
        cards: [{ artifact, descendantCount: 0 }],
        complete: true,
        count: 1,
        id: "TODO",
        label: "To do",
      },
    ],
    populationRevision: REVISION,
    rootIds: [UUID],
  };

  it("parses and coerces dates", () => {
    const parsed = projectArtifactBoardPageResponseValidator.parse(response);
    expect(parsed.lanes[0]?.cards[0]?.artifact.createdAt).toBeInstanceOf(Date);
  });

  it("accepts an assignee, a later version, and multi-char cursor fields", () => {
    const parsed = projectArtifactBoardPageResponseValidator.parse({
      ...response,
      nextCursor: "cursor-2",
      projectVersion: "v12",
      lanes: [
        {
          ...response.lanes[0],
          cards: [
            {
              artifact: {
                ...artifact,
                currentVersion: 3,
                assigneeId: UUID,
                assignee: {
                  avatarUrl: null,
                  email: "a@example.com",
                  firstName: "A",
                  id: UUID,
                  lastName: null,
                },
              },
              descendantCount: 0,
            },
          ],
        },
      ],
    });
    expect(parsed.nextCursor).toBe("cursor-2");
    expect(parsed.projectVersion).toBe("v12");
    expect(parsed.lanes[0]?.cards[0]?.artifact.assignee?.email).toBe(
      "a@example.com"
    );
  });

  it("rejects a short populationRevision", () => {
    const result = projectArtifactBoardPageResponseValidator.safeParse({
      ...response,
      populationRevision: "abc",
    });
    expect(result.error?.issues[0]?.path).toEqual(["populationRevision"]);
  });

  it("rejects a negative descendantCount", () => {
    const result = projectArtifactBoardPageResponseValidator.safeParse({
      ...response,
      lanes: [
        {
          ...response.lanes[0],
          cards: [{ artifact, descendantCount: -1 }],
        },
      ],
    });
    expect(result.error?.issues[0]?.path).toEqual([
      "lanes",
      0,
      "cards",
      0,
      "descendantCount",
    ]);
  });
});

function unrecognizedKeys(issue: unknown): unknown {
  if (typeof issue === "object" && issue !== null && "keys" in issue) {
    return issue.keys;
  }
  return undefined;
}

describe("project artifact board constants", () => {
  it("pins wire strings", () => {
    expect(PROJECT_ARTIFACT_BOARD_INVALID_CURSOR_MESSAGE).toBe(
      "Invalid project artifact board query"
    );
    expect(PROJECT_ARTIFACT_BOARD_UNASSIGNED_FILTER).toBe("__unassigned__");
  });
});
