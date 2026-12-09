import { ArtifactType } from "@repo/api/src/types/artifact";
import { BranchStatus } from "@repo/api/src/types/branch";
import {
  CustomFieldEntityType,
  CustomFieldType,
} from "@repo/api/src/types/custom-field";
import { IssueStatus } from "@repo/api/src/types/document";
import {
  ProjectArtifactBoardGroup,
  ProjectArtifactBoardKind,
  ProjectArtifactBoardPageError,
  type ProjectArtifactBoardPageQuery,
} from "@repo/api/src/types/project-artifact-board-page";
import { PROJECT_ARTIFACT_LANE_POLICY_VERSION } from "@repo/api/src/types/project-artifact-lane-policy";
import { ProjectArtifactPlacementGroupField } from "@repo/api/src/types/project-artifact-placement";
import { Prisma } from "@repo/database";
import { log } from "@repo/observability/log";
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
  txOptions: vi.fn(),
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
      tx: (run: (db: unknown) => unknown, options: unknown) => {
        mocks.txOptions(options);
        return run(client());
      },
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

let roots = [
  artifact("00000000-0000-4000-8000-000000000011", IssueStatus.Todo, 1),
  artifact("00000000-0000-4000-8000-000000000012", IssueStatus.Todo, 2),
  artifact("00000000-0000-4000-8000-000000000013", IssueStatus.Done, 3),
];

function artifact(id: string, status: IssueStatus, order: number) {
  return boardPageArtifact(id, status, order, {
    organizationId: ORGANIZATION_ID,
    projectId: PROJECT_ID,
  });
}

function query(
  overrides: Partial<ProjectArtifactBoardPageQuery> = {}
): ProjectArtifactBoardPageQuery {
  return {
    groupBy: ProjectArtifactBoardGroup.Status,
    pageSize: 1,
    ...overrides,
  };
}

const VIEWER_ID = "00000000-0000-4000-8000-000000000099";
const REVISION_DIGEST = "d".repeat(64);

function aggregateRows(loadedThrough: number) {
  const lanes = new Map<string, { count: number; loadedCount: number }>();
  for (const [index, root] of roots.entries()) {
    const lane = lanes.get(root.status) ?? { count: 0, loadedCount: 0 };
    lane.count += 1;
    lane.loadedCount += index < loadedThrough ? 1 : 0;
    lanes.set(root.status, lane);
  }
  return [...lanes].map(([laneId, lane]) => ({
    ...lane,
    digest: REVISION_DIGEST,
    laneId,
    total: roots.length,
  }));
}

let pageOffset = 0;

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
  mocks.queryRaw.mockImplementation((sql: BoardRawSql) => {
    switch (boardRawSqlKind(sql)) {
      case "optional-status":
        return Promise.resolve([{ statusJson: "{}" }]);
      case "aggregate":
        return Promise.resolve(aggregateRows(pageOffset + 1));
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
  mocks.resolveLanePolicy.mockReset();
  mocks.resolveLanePolicy.mockResolvedValue(null);
  mocks.readPlacementState.mockReset();
  mocks.readPlacementState.mockResolvedValue({
    projectVersions: { [PROJECT_ID]: "placement-v1" },
  });
  mocks.txOptions.mockReset();
  mocks.customFieldFindFirst.mockReset();
  mocks.customFieldFindFirst.mockResolvedValue(null);
  mocks.documentDetails.mockReset();
  mocks.documentDetails.mockResolvedValue([]);
});

afterEach(() => {
  vi.restoreAllMocks();
});

function read(overrides: Partial<ProjectArtifactBoardPageQuery> = {}) {
  return projectArtifactBoardPageService.read(
    PROJECT_ID,
    ORGANIZATION_ID,
    query(overrides),
    {
      statusEvidence: BoardStatusEvidence.Stored,
      userId: VIEWER_ID,
    }
  );
}

it.each([
  [
    "Issue-only with hide-completed off skips optional Branch status",
    { kinds: [ProjectArtifactBoardKind.Issue] },
    false,
  ],
  [
    "Issue-only with hide-completed on reads descendant Branch status",
    { hideCompletedItems: true, kinds: [ProjectArtifactBoardKind.Issue] },
    true,
  ],
  ["empty kinds leaves Branch status unrestricted", { kinds: [] }, true],
  [
    "Branch included reads optional Branch status",
    {
      kinds: [ProjectArtifactBoardKind.Issue, ProjectArtifactBoardKind.Branch],
    },
    true,
  ],
] as const)("%s", async (_name, filters, readsOptionalStatus) => {
  const attempted: string[] = [];
  const priorRead = mocks.queryRaw.getMockImplementation();
  mocks.queryRaw.mockImplementation((statement: BoardRawSql) => {
    attempted.push(boardRawSqlKind(statement));
    return priorRead?.(statement) ?? Promise.resolve([]);
  });

  const result = await read({ filters });
  expect(result.ok).toBe(true);
  expect(attempted).toEqual(
    readsOptionalStatus
      ? ["optional-status", "aggregate", "page", "descendants"]
      : ["aggregate", "page", "descendants"]
  );
  expect(mocks.txOptions).toHaveBeenCalledTimes(1);
});

it("uses the page's derived Branch status to place a card in its counted lane", async () => {
  const branch = {
    ...artifact("00000000-0000-4000-8000-000000000014", IssueStatus.Todo, 4),
    type: ArtifactType.Branch,
    subtype: null,
    status: BranchStatus.Open,
  };
  const statusJson = JSON.stringify({ [branch.id]: BranchStatus.Merged });
  const requiredMaps: unknown[] = [];
  const attempted: [string, number][] = [];
  mocks.findMany.mockResolvedValue([branch]);
  mocks.queryRaw.mockImplementation((sql: BoardRawSql) => {
    const kind = boardRawSqlKind(sql);
    attempted.push([kind, mocks.txOptions.mock.calls.length]);
    if (kind === "aggregate" || kind === "page") {
      requiredMaps.push(sql.values[0]);
    }
    switch (kind) {
      case "optional-status":
        return Promise.resolve([{ statusJson }]);
      case "aggregate":
        return Promise.resolve([
          {
            laneId: BranchStatus.Merged,
            count: 1,
            loadedCount: 1,
            digest: REVISION_DIGEST,
            total: 1,
          },
        ]);
      case "page":
        return Promise.resolve([
          { id: branch.id, status: BranchStatus.Merged },
        ]);
      default:
        return Promise.resolve([]);
    }
  });

  const result = await read();
  expect(result.ok).toBe(true);
  if (!result.ok) {
    throw new Error("Board read failed");
  }
  expect(result.value.rootIds).toEqual([branch.id]);
  expect(result.value.lanes).toEqual([
    expect.objectContaining({
      id: BranchStatus.Merged,
      count: 1,
      cards: [
        expect.objectContaining({
          artifact: expect.objectContaining({ status: BranchStatus.Merged }),
        }),
      ],
    }),
  ]);
  expect(requiredMaps).toEqual([statusJson, statusJson]);
  expect(mocks.txOptions).toHaveBeenCalledTimes(1);
  expect(attempted).toEqual([
    ["optional-status", 1],
    ["aggregate", 1],
    ["page", 1],
    ["descendants", 1],
  ]);
});

it("rolls back optional PR failure and preserves stored Review in a fresh snapshot", async () => {
  const warning = vi.spyOn(log, "warn").mockImplementation(() => undefined);
  const branch = {
    ...artifact("00000000-0000-4000-8000-000000000014", IssueStatus.Todo, 4),
    type: ArtifactType.Branch,
    subtype: null,
    status: BranchStatus.Review,
  };
  const attempted: Array<{
    kind: string;
    sql: string;
    statusJson: unknown;
    transaction: number;
  }> = [];
  mocks.findMany.mockResolvedValue([branch]);
  mocks.queryRaw.mockImplementation((statement: BoardRawSql) => {
    const kind = boardRawSqlKind(statement);
    const transaction = mocks.txOptions.mock.calls.length;
    attempted.push({
      kind,
      sql: statement.sql,
      statusJson: statement.values[0],
      transaction,
    });
    if (kind === "optional-status") {
      return Promise.reject(new Error("selected PR enrichment unavailable"));
    }
    if (kind === "aggregate") {
      return Promise.resolve([
        {
          laneId: BranchStatus.Review,
          count: 1,
          loadedCount: 1,
          digest: REVISION_DIGEST,
          total: 1,
        },
      ]);
    }
    return kind === "page"
      ? Promise.resolve([{ id: branch.id, status: BranchStatus.Review }])
      : Promise.resolve([]);
  });

  const result = await read();
  expect(result).toMatchObject({
    ok: true,
    value: {
      rootIds: [branch.id],
      lanes: [
        {
          id: BranchStatus.Review,
          count: 1,
          cards: [{ artifact: { status: BranchStatus.Review } }],
        },
      ],
    },
  });
  expect(mocks.txOptions).toHaveBeenCalledTimes(2);
  expect(attempted.map(({ kind, transaction }) => [kind, transaction])).toEqual(
    [
      ["optional-status", 1],
      ["aggregate", 2],
      ["page", 2],
      ["descendants", 2],
    ]
  );
  expect(mocks.txOptions).toHaveBeenNthCalledWith(1, {
    isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
  });
  expect(mocks.txOptions).toHaveBeenNthCalledWith(2, {
    isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
  });
  expect(attempted[0]?.sql).toContain("selected_pull_request");
  expect(attempted[1]?.sql).not.toContain("selected_pull_request");
  expect(attempted[2]?.sql).not.toContain("selected_pull_request");
  expect(attempted[1]?.statusJson).toBe("{}");
  expect(attempted[2]?.statusJson).toBe("{}");
  expect(warning).toHaveBeenCalledWith(
    "telemetry.enrichment_failed",
    expect.objectContaining({
      enrichmentKind: "board_branch_status",
      organizationId: ORGANIZATION_ID,
      occurrences: 1,
    })
  );
});

const REQUIRED_FAILURES = [
  ["unknown", () => new Error("required aggregate unavailable")],
  [
    "cancelled 57014",
    () =>
      Object.assign(new Error("cancelled"), {
        code: "P2010",
        meta: { code: "57014" },
      }),
  ],
  [
    "expired P2028",
    () => Object.assign(new Error("expired"), { code: "P2028" }),
  ],
  [
    "raw aborted 25P02",
    () =>
      Object.assign(new Error("aborted"), {
        code: "P2010",
        meta: { code: "25P02" },
      }),
  ],
  [
    "raw serialization 40001",
    () =>
      Object.assign(new Error("serialization"), {
        code: "P2010",
        meta: { code: "40001" },
      }),
  ],
  [
    "adapter aborted 25P02",
    () =>
      Object.assign(new Error("aborted"), {
        code: "P2010",
        meta: { driverAdapterError: { cause: { originalCode: "25P02" } } },
      }),
  ],
  [
    "adapter serialization 40001",
    () =>
      Object.assign(new Error("serialization"), {
        code: "P2010",
        meta: { driverAdapterError: { cause: { originalCode: "40001" } } },
      }),
  ],
] as const;

it.each(REQUIRED_FAILURES)(
  "never replays the required Board aggregate after %s",
  async (_name, makeFailure) => {
    const failure = makeFailure();
    const attempted: string[] = [];
    mocks.queryRaw.mockImplementation((statement: BoardRawSql) => {
      const kind = boardRawSqlKind(statement);
      attempted.push(kind);
      return kind === "optional-status"
        ? Promise.resolve([{ statusJson: "{}" }])
        : Promise.reject(failure);
    });

    await expect(read()).rejects.toBe(failure);
    expect(mocks.txOptions).toHaveBeenCalledTimes(1);
    expect(attempted).toEqual(["optional-status", "aggregate"]);
  }
);

it("never replays the required Board page or artifact read", async () => {
  const pageFailure = new Error("required page unavailable");
  const attempted: string[] = [];
  mocks.queryRaw.mockImplementation((statement: BoardRawSql) => {
    const kind = boardRawSqlKind(statement);
    attempted.push(kind);
    switch (kind) {
      case "optional-status":
        return Promise.resolve([{ statusJson: "{}" }]);
      case "aggregate":
        return Promise.resolve(aggregateRows(1));
      default:
        return Promise.reject(pageFailure);
    }
  });
  await expect(read()).rejects.toBe(pageFailure);
  expect(mocks.txOptions).toHaveBeenCalledTimes(1);
  expect(attempted).toEqual(["optional-status", "aggregate", "page"]);

  mocks.txOptions.mockClear();
  mocks.queryRaw.mockReset();
  mocks.queryRaw.mockImplementation((statement: BoardRawSql) => {
    switch (boardRawSqlKind(statement)) {
      case "optional-status":
        return Promise.resolve([{ statusJson: "{}" }]);
      case "aggregate":
        return Promise.resolve(aggregateRows(1));
      case "page":
        return Promise.resolve(
          roots.slice(0, 1).map(({ id, status }) => ({ id, status }))
        );
      default:
        return Promise.resolve([]);
    }
  });
  const artifactFailure = new Error("required artifact read unavailable");
  mocks.findMany.mockRejectedValueOnce(artifactFailure);
  await expect(read()).rejects.toBe(artifactFailure);
  expect(mocks.txOptions).toHaveBeenCalledTimes(1);
});

describe("CT-08 AC-001 board lane pagination service", () => {
  it("reads only the page's artifacts and maps the database lane aggregate", async () => {
    const first = await read();
    if (!first.ok) {
      throw new Error(first.error.message);
    }
    expect(first.value.lanes).toMatchObject([
      { id: IssueStatus.Todo, count: 2, complete: false },
      { id: IssueStatus.Done, count: 1, complete: false },
    ]);
    expect(first.value.lanes[0]?.cards.map((card) => card.artifact.id)).toEqual(
      [roots[0]?.id]
    );
    expect(first.value.rootIds).toEqual([roots[0]?.id]);
    expect(first.value.nextCursor).toBeDefined();
    expect(first.value.projectVersion).toBe("placement-v1");
    expect(mocks.findMany).toHaveBeenCalledTimes(1);
    expect(mocks.findMany.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        where: expect.objectContaining({
          id: { in: [roots[0]?.id] },
          organizationId: ORGANIZATION_ID,
          projectId: PROJECT_ID,
        }),
      })
    );
    expect(mocks.readPlacementState).toHaveBeenCalledWith(
      expect.anything(),
      ORGANIZATION_ID,
      [PROJECT_ID]
    );
    expect(mocks.txOptions).toHaveBeenCalledWith({
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
    });
  });

  it("continues with the cursor's offset and ends without a cursor", async () => {
    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const result = await read(cursor ? { cursor } : {});
      if (!result.ok) {
        throw new Error(result.error.message);
      }
      seen.push(...result.value.rootIds);
      cursor = result.value.nextCursor;
      pageOffset += 1;
    } while (cursor);
    expect(seen).toEqual(roots.map((root) => root.id));
  });

  it("ISS-12929 724-F4 carries each document card's current version and omits an unread one", async () => {
    mocks.documentDetails.mockResolvedValue([
      { artifactId: roots[0]?.id, latestVersion: 4 },
    ]);
    mocks.queryRaw.mockImplementation((sql: BoardRawSql) => {
      switch (boardRawSqlKind(sql)) {
        case "aggregate":
          return Promise.resolve(aggregateRows(2));
        case "page":
          return Promise.resolve(roots.slice(0, 2).map(({ id }) => ({ id })));
        default:
          return Promise.resolve([]);
      }
    });
    const result = await read({ pageSize: 2 });
    if (!result.ok) {
      throw new Error(result.error.message);
    }
    const cards = result.value.lanes.flatMap((lane) => lane.cards);
    expect(cards[0]?.artifact.currentVersion).toBe(4);
    expect(cards[1]?.artifact).not.toHaveProperty("currentVersion");
  });

  it("ISS-12929 724-F4 keeps the board read when the version enrichment fails", async () => {
    mocks.documentDetails.mockRejectedValue(new Error("versions unavailable"));
    const result = await read();
    if (!result.ok) {
      throw new Error(result.error.message);
    }
    expect(result.value.rootIds).toEqual([roots[0]?.id]);
    expect(
      result.value.lanes.flatMap((lane) => lane.cards)[0]?.artifact
    ).not.toHaveProperty("currentVersion");
  });

  it("returns the authoritative optional adapter policy with the board read", async () => {
    mocks.resolveLanePolicy.mockResolvedValue({
      field: ProjectArtifactPlacementGroupField.Status,
      revision: "policy-v1",
      version: PROJECT_ARTIFACT_LANE_POLICY_VERSION,
      wipLimitByLane: { [IssueStatus.Todo]: 4 },
    });
    const result = await read();
    expect(result).toMatchObject({
      ok: true,
      value: { lanePolicy: { revision: "policy-v1" } },
    });
  });

  it("rejects malformed, regrouped and stale cursors without returning plausible data", async () => {
    expect(await read({ cursor: "not-a-board-cursor" })).toMatchObject({
      ok: false,
      error: { code: ProjectArtifactBoardPageError.InvalidCursor },
    });
    expect(mocks.queryRaw).not.toHaveBeenCalled();
    expect(mocks.txOptions).not.toHaveBeenCalled();
    expect(mocks.resolveLanePolicy).not.toHaveBeenCalled();

    const first = await read();
    if (!(first.ok && first.value.nextCursor)) {
      throw new Error("expected first board page cursor");
    }
    expect(
      await read({
        cursor: first.value.nextCursor,
        groupBy: ProjectArtifactBoardGroup.Priority,
      })
    ).toMatchObject({
      ok: false,
      error: { code: ProjectArtifactBoardPageError.StaleRevision },
    });
    expect(
      await read({
        cursor: first.value.nextCursor,
        filters: { search: "another population" },
      })
    ).toMatchObject({
      ok: false,
      error: { code: ProjectArtifactBoardPageError.StaleRevision },
    });
  });

  it("fails the whole read when the authoritative projection fails", async () => {
    const failure = new Error("projection unavailable");
    mocks.queryRaw.mockImplementation((statement: BoardRawSql) =>
      boardRawSqlKind(statement) === "optional-status"
        ? Promise.resolve([{ statusJson: "{}" }])
        : Promise.reject(failure)
    );
    await expect(read()).rejects.toBe(failure);
    expect(mocks.txOptions).toHaveBeenCalledTimes(1);
  });
});

describe("AC-5 board lanes by a custom field (ISS-14150)", () => {
  const FIELD_ID = "00000000-0000-4000-8000-000000000071";
  const OTHER_FIELD_ID = "00000000-0000-4000-8000-000000000072";
  const OPTION_A = "00000000-0000-4000-8000-000000000081";
  const EMPTY_LANE = "__empty__";
  const laneByRoot = new Map<string, string>();

  function customLaneRaw(pageLimit = 3) {
    const seen: BoardRawSql[] = [];
    mocks.queryRaw.mockImplementation((statement: BoardRawSql) => {
      seen.push(statement);
      switch (boardRawSqlKind(statement)) {
        case "optional-status":
          return Promise.resolve([{ statusJson: "{}" }]);
        case "aggregate":
          return Promise.resolve([
            {
              count: 2,
              digest: REVISION_DIGEST,
              laneId: OPTION_A,
              loadedCount: 2,
              total: 3,
            },
            {
              count: 1,
              digest: REVISION_DIGEST,
              laneId: EMPTY_LANE,
              loadedCount: 1,
              total: 3,
            },
          ]);
        case "page":
          return Promise.resolve(
            roots.slice(0, pageLimit).map(({ id, status }) => ({
              id,
              laneId: laneByRoot.get(id),
              status,
            }))
          );
        default:
          return Promise.resolve([]);
      }
    });
    return seen;
  }

  beforeEach(() => {
    laneByRoot.clear();
    laneByRoot.set(roots[0]?.id ?? "", OPTION_A);
    laneByRoot.set(roots[1]?.id ?? "", EMPTY_LANE);
    laneByRoot.set(roots[2]?.id ?? "", OPTION_A);
  });

  it("AC-5: an enum field lanes the cards by the page rows' lane values", async () => {
    mocks.customFieldFindFirst.mockResolvedValue({
      fieldType: CustomFieldType.Enum,
    });
    const seen = customLaneRaw();
    const result = await read({ groupFieldId: FIELD_ID, pageSize: 3 });
    if (!result.ok) {
      throw new Error(result.error.message);
    }
    expect(result.value.lanes.map((lane) => lane.id)).toEqual([
      OPTION_A,
      EMPTY_LANE,
    ]);
    expect(
      result.value.lanes[0]?.cards.map((card) => card.artifact.id)
    ).toEqual([roots[0]?.id, roots[2]?.id]);
    expect(
      result.value.lanes[1]?.cards.map((card) => card.artifact.id)
    ).toEqual([roots[1]?.id]);
    expect(mocks.customFieldFindFirst).toHaveBeenCalledWith({
      where: {
        id: FIELD_ID,
        organizationId: ORGANIZATION_ID,
        entityTypes: { has: CustomFieldEntityType.Document },
      },
      select: { fieldType: true },
    });
    expect(result.value.appliedGroupFieldId).toBe(FIELD_ID);
    const aggregate = seen.find(
      (statement) => boardRawSqlKind(statement) === "aggregate"
    );
    expect(aggregate?.sql).toContain("custom_field_values");
    expect(aggregate?.values).toContain(FIELD_ID);
  });

  it("AC-5: a reference field's lanes carry the target name the database returns", async () => {
    mocks.customFieldFindFirst.mockResolvedValue({
      fieldType: CustomFieldType.Reference,
    });
    const seen: BoardRawSql[] = [];
    mocks.queryRaw.mockImplementation((statement: BoardRawSql) => {
      seen.push(statement);
      switch (boardRawSqlKind(statement)) {
        case "optional-status":
          return Promise.resolve([{ statusJson: "{}" }]);
        case "aggregate":
          return Promise.resolve([
            {
              count: 3,
              digest: REVISION_DIGEST,
              label: "ISS-7",
              laneId: OPTION_A,
              loadedCount: 3,
              total: 3,
            },
          ]);
        case "page":
          return Promise.resolve(
            roots.map(({ id, status }) => ({ id, laneId: OPTION_A, status }))
          );
        default:
          return Promise.resolve([]);
      }
    });
    const result = await read({ groupFieldId: FIELD_ID, pageSize: 3 });
    if (!result.ok) {
      throw new Error(result.error.message);
    }
    expect(result.value.lanes).toMatchObject([
      { id: OPTION_A, label: "ISS-7", count: 3 },
    ]);
    const aggregate = seen.find(
      (statement) => boardRawSqlKind(statement) === "aggregate"
    );
    expect(aggregate?.sql).toContain("custom_field_value_references");
    expect(aggregate?.sql).toContain("lane_label");
  });

  it("AC-5: an enum field's lanes carry no server label, so the id stands", async () => {
    mocks.customFieldFindFirst.mockResolvedValue({
      fieldType: CustomFieldType.Enum,
    });
    const seen = customLaneRaw();
    const result = await read({ groupFieldId: FIELD_ID, pageSize: 3 });
    if (!result.ok) {
      throw new Error(result.error.message);
    }
    expect(result.value.lanes[0]).toMatchObject({
      id: OPTION_A,
      label: OPTION_A,
    });
    const aggregate = seen.find(
      (statement) => boardRawSqlKind(statement) === "aggregate"
    );
    expect(aggregate?.sql).toContain("NULL::text");
  });

  it("AC-5: a field the organization does not have lanes by groupBy", async () => {
    mocks.customFieldFindFirst.mockResolvedValue(null);
    const result = await read({ groupFieldId: FIELD_ID });
    if (!result.ok) {
      throw new Error(result.error.message);
    }
    expect(result.value.lanes.map((lane) => lane.id)).toEqual([
      IssueStatus.Todo,
      IssueStatus.Done,
    ]);
    const statements = mocks.queryRaw.mock.calls.map((call) =>
      String(call[0]?.sql)
    );
    expect(statements.some((sql) => sql.includes("custom_field_values"))).toBe(
      false
    );
    expect(result.value.appliedGroupFieldId).toBeNull();
  });

  it("PR #9898 review: a page read with no group field says nothing about one", async () => {
    const result = await read({});
    if (!result.ok) {
      throw new Error(result.error.message);
    }
    expect(result.value).not.toHaveProperty("appliedGroupFieldId");
  });

  it("AC-5: a field type that cannot group lanes by groupBy", async () => {
    mocks.customFieldFindFirst.mockResolvedValue({
      fieldType: CustomFieldType.Text,
    });
    const result = await read({ groupFieldId: FIELD_ID });
    if (!result.ok) {
      throw new Error(result.error.message);
    }
    expect(result.value.lanes.map((lane) => lane.id)).toEqual([
      IssueStatus.Todo,
      IssueStatus.Done,
    ]);
    expect(result.value.appliedGroupFieldId).toBeNull();
  });

  it("AC-5: a cursor minted for one field is refused for another", async () => {
    mocks.customFieldFindFirst.mockResolvedValue({
      fieldType: CustomFieldType.Enum,
    });
    customLaneRaw(1);
    const first = await read({ groupFieldId: FIELD_ID, pageSize: 1 });
    if (!first.ok) {
      throw new Error(first.error.message);
    }
    const cursor = first.value.nextCursor;
    expect(cursor).toBeDefined();
    const other = await read({
      cursor,
      groupFieldId: OTHER_FIELD_ID,
      pageSize: 1,
    });
    expect(other.ok).toBe(false);
    if (!other.ok) {
      expect(other.error.code).toBe(
        ProjectArtifactBoardPageError.StaleRevision
      );
    }
    const unscoped = await read({ cursor, pageSize: 1 });
    expect(unscoped.ok).toBe(false);
  });
});
