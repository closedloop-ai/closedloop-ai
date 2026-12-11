import { BranchStatus } from "@repo/api/src/types/branch";
import { IssueStatus } from "@repo/api/src/types/document";
import {
  ProjectArtifactBoardGroup,
  ProjectArtifactBoardKind,
  type ProjectArtifactBoardPageQuery,
  ProjectArtifactBoardStatusMatch,
} from "@repo/api/src/types/project-artifact-board-page";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type BoardRawSql,
  boardPageArtifact,
  boardRawSqlKind,
} from "@/__tests__/support/artifacts/project-artifact-board-page-service.test-harness";

type ArtifactFindArgs = {
  where?: { id?: { in?: string[] } };
};

const mocks = vi.hoisted(() => ({
  customFieldFindFirst: vi.fn(),
  documentDetails: vi.fn(),
  findMany: vi.fn(),
  queryRaw: vi.fn(),
  readPlacementState: vi.fn(),
  resolveLanePolicy: vi.fn(),
}));

vi.mock("@repo/database", async () => {
  const actual =
    await vi.importActual<typeof import("@repo/database")>("@repo/database");
  const client = () => ({
    artifact: { findMany: mocks.findMany },
    customField: { findFirst: mocks.customFieldFindFirst },
    documentDetail: { findMany: mocks.documentDetails },
    $queryRaw: mocks.queryRaw,
  });
  return {
    ...actual,
    withDb: Object.assign((run: (db: unknown) => unknown) => run(client()), {
      tx: (run: (db: unknown) => unknown) => run(client()),
    }),
  };
});

vi.mock("@/app/documents/project-artifact-placement-service-support", () => ({
  readPlacementState: mocks.readPlacementState,
}));

vi.mock("./project-artifact-lane-policy", () => ({
  resolveProjectArtifactLanePolicy: mocks.resolveLanePolicy,
}));

import { projectArtifactBoardPageService } from "./project-artifact-board-page-service";
import { BoardStatusEvidence } from "./project-artifact-board-roots";
import { boardStatusFailureThrottle } from "./project-artifact-board-status-telemetry";

const PROJECT_ID = "00000000-0000-4000-8000-000000000001";
const ORGANIZATION_ID = "00000000-0000-4000-8000-000000000002";
const VIEWER_ID = "00000000-0000-4000-8000-000000000099";
const REVISION_DIGEST = "d".repeat(64);

let roots: ReturnType<typeof artifact>[] = [];
let pageOffset = 0;

describe("ISS-13822 board page represented counts", () => {
  beforeEach(() => {
    boardStatusFailureThrottle.clear();
    roots = [
      artifact("00000000-0000-4000-8000-000000000011", IssueStatus.Todo, 1),
      artifact("00000000-0000-4000-8000-000000000012", IssueStatus.Todo, 2),
      artifact("00000000-0000-4000-8000-000000000013", IssueStatus.Done, 3),
    ];
    pageOffset = 0;
    mocks.findMany.mockReset();
    mocks.findMany.mockImplementation((args: ArtifactFindArgs) => {
      const ids = args.where?.id?.in ?? [];
      return Promise.resolve(roots.filter((root) => ids.includes(root.id)));
    });
    mocks.queryRaw.mockReset();
    mocks.resolveLanePolicy.mockReset();
    mocks.resolveLanePolicy.mockResolvedValue(null);
    mocks.readPlacementState.mockReset();
    mocks.readPlacementState.mockResolvedValue({
      projectVersions: { [PROJECT_ID]: "placement-v1" },
    });
    mocks.customFieldFindFirst.mockReset();
    mocks.customFieldFindFirst.mockResolvedValue(null);
    mocks.documentDetails.mockReset();
    mocks.documentDetails.mockResolvedValue([]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("ISS-13822 AC-2 AC-3 AC-9 reports the represented lane count on every page and completes on root cards", async () => {
    const [todoA, todoB] = roots;
    if (!(todoA && todoB)) {
      throw new Error("Expected two Todo roots");
    }
    roots = [todoA, todoB];
    mocks.queryRaw.mockImplementation((sql: BoardRawSql) => {
      switch (boardRawSqlKind(sql)) {
        case "optional-status":
          return Promise.resolve([{ statusJson: "{}" }]);
        case "aggregate":
          return Promise.resolve([
            {
              count: 2,
              digest: REVISION_DIGEST,
              laneId: IssueStatus.Todo,
              loadedCount: pageOffset + 1,
              pageDescendantCounts:
                pageOffset === 0 ? { [todoA.id]: 3 } : { [todoB.id]: 0 },
              representedCount: 5,
              total: 2,
            },
          ]);
        case "page":
          return Promise.resolve(
            roots
              .slice(pageOffset, pageOffset + 1)
              .map(({ id, status }) => ({ id, status }))
          );
        default:
          return Promise.resolve([]);
      }
    });
    const first = await read();
    if (!(first.ok && first.value.nextCursor)) {
      throw new Error("Expected a second root page");
    }
    expect(first.value.lanes).toMatchObject([
      { complete: false, count: 2, id: IssueStatus.Todo, representedCount: 5 },
    ]);
    expect(first.value.lanes[0]?.cards).toMatchObject([
      { artifact: { id: todoA.id }, representedDescendantCount: 3 },
    ]);
    pageOffset = 1;
    const second = await read({ cursor: first.value.nextCursor });
    if (!second.ok) {
      throw new Error(second.error.message);
    }
    expect(second.value.lanes).toMatchObject([
      { complete: true, count: 2, id: IssueStatus.Todo, representedCount: 5 },
    ]);
    expect(second.value.lanes[0]?.cards).toMatchObject([
      { artifact: { id: todoB.id }, representedDescendantCount: 0 },
    ]);
    expect(second.value.nextCursor).toBeUndefined();
  });

  it.each([
    [{ hideCompletedItems: true }, true],
    [
      {
        kindStatuses: [
          {
            kind: ProjectArtifactBoardKind.Branch,
            match: ProjectArtifactBoardStatusMatch.Only,
            statuses: [BranchStatus.Review],
          },
        ],
      },
      true,
    ],
    [
      {
        kindStatuses: [
          {
            kind: ProjectArtifactBoardKind.Issue,
            match: ProjectArtifactBoardStatusMatch.Only,
            statuses: [IssueStatus.Todo],
          },
        ],
      },
      false,
    ],
    [{ assigneeIds: [VIEWER_ID] }, false],
  ] as const)(
    "ISS-13822 AC-4 reads non-root Branch statuses only for a status-reading filter (%o)",
    async (filters, includeDescendants) => {
      const statusReads: BoardRawSql[] = [];
      mocks.queryRaw.mockImplementation((sql: BoardRawSql) => {
        switch (boardRawSqlKind(sql)) {
          case "optional-status":
            statusReads.push(sql);
            return Promise.resolve([{ statusJson: "{}" }]);
          case "aggregate":
            return Promise.resolve(aggregateRows());
          case "page":
            return Promise.resolve(
              roots
                .slice(pageOffset, pageOffset + 1)
                .map(({ id, status }) => ({ id, status }))
            );
          default:
            return Promise.resolve([]);
        }
      });
      await read({ filters });
      const [statusRead] = statusReads;
      expect(statusReads).toHaveLength(1);
      expect(statusRead?.values).toContain(includeDescendants);
      expect(statusRead?.values).not.toContain(!includeDescendants);
    }
  );
});

function artifact(id: string, status: IssueStatus, order: number) {
  return boardPageArtifact(id, status, order, {
    organizationId: ORGANIZATION_ID,
    projectId: PROJECT_ID,
  });
}

function aggregateRows() {
  return [
    {
      count: roots.length,
      digest: REVISION_DIGEST,
      laneId: IssueStatus.Todo,
      loadedCount: pageOffset + 1,
      total: roots.length,
    },
  ];
}

function read(overrides: Partial<ProjectArtifactBoardPageQuery> = {}) {
  return projectArtifactBoardPageService.read(
    PROJECT_ID,
    ORGANIZATION_ID,
    {
      groupBy: ProjectArtifactBoardGroup.Status,
      pageSize: 1,
      ...overrides,
    },
    { statusEvidence: BoardStatusEvidence.Stored, userId: VIEWER_ID }
  );
}
