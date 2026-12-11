import { describe, expect, it } from "vitest";
import { ArtifactType } from "../artifact";
import { IssueStatus } from "../document";
import { projectArtifactBoardPageResponseValidator } from "../project-artifact-board-page";

const UUID = "00000000-0000-4000-8000-000000000001";

function response(
  lane: Record<string, unknown> = {},
  card: Record<string, unknown> = {}
) {
  return {
    lanes: [
      {
        cards: [
          {
            artifact: {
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
              status: IssueStatus.Todo,
              subtype: null,
              type: ArtifactType.Document,
              updatedAt: "2026-01-01T00:00:00Z",
            },
            descendantCount: 0,
            ...card,
          },
        ],
        complete: true,
        count: 1,
        id: IssueStatus.Todo,
        label: "To do",
        ...lane,
      },
    ],
    populationRevision: "a".repeat(64),
    rootIds: [UUID],
  };
}

describe("ISS-13822 board page represented counts", () => {
  it("AC-9 parses a lane's represented count and a card's represented descendants", () => {
    const parsed = projectArtifactBoardPageResponseValidator.parse(
      response({ representedCount: 4 }, { representedDescendantCount: 3 })
    );
    expect(parsed.lanes[0]?.representedCount).toBe(4);
    expect(parsed.lanes[0]?.cards[0]?.representedDescendantCount).toBe(3);
  });

  it("parses a response from an API older than the represented counts", () => {
    const parsed = projectArtifactBoardPageResponseValidator.parse(response());
    expect(parsed.lanes[0]?.count).toBe(1);
    expect(parsed.lanes[0]).not.toHaveProperty("representedCount");
    expect(parsed.lanes[0]?.cards[0]).not.toHaveProperty(
      "representedDescendantCount"
    );
  });

  it.each([-1, 1.5, "4", null])(
    "refuses a malformed represented lane count (%s)",
    (representedCount) => {
      expect(
        projectArtifactBoardPageResponseValidator.safeParse(
          response({ representedCount })
        ).success
      ).toBe(false);
    }
  );

  it.each([-1, 1.5, "3", null])(
    "refuses a malformed represented descendant count (%s)",
    (representedDescendantCount) => {
      expect(
        projectArtifactBoardPageResponseValidator.safeParse(
          response({}, { representedDescendantCount })
        ).success
      ).toBe(false);
    }
  );
});
