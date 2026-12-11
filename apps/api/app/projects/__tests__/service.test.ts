import { DocumentStatus } from "@repo/api/src/types/document";
import { GitHubIssueSyncState } from "@repo/api/src/types/github-issue-sync";
import {
  PROJECT_COMPLETION_ARTIFACT_TYPE,
  ProjectStatus,
} from "@repo/api/src/types/project";
import { Result } from "@repo/api/src/types/result";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from "vitest";
import { sourceVisibleProjectWhere } from "@/lib/github/source-access";

const indexAfterCommit = vi.hoisted(() => vi.fn());
const waitUntil = vi.hoisted(() => vi.fn());

vi.mock("@repo/database", () => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
}));

vi.mock("@vercel/functions", () => ({ waitUntil }));

vi.mock("@/lib/slug-generator", () => ({
  generateSlug: vi.fn(async () => "PRO-1"),
}));

vi.mock("@/app/search/search-index-service", async () => {
  const actual = await vi.importActual<
    typeof import("@/app/search/search-index-service")
  >("@/app/search/search-index-service");
  return {
    ...actual,
    searchIndexService: { indexAfterCommit, removeAfterCommit: vi.fn() },
  };
});

import {
  MAX_PROJECT_TEAMS,
  PROJECT_TEAM_CAP_MESSAGE,
} from "@repo/api/src/types/project";
import { withDb } from "@repo/database";
import { createHostileOrderedFindMany } from "@/__tests__/utils/hostile-order-planner.test-helpers";
import {
  InvalidProjectTeamsError,
  InvalidProjectTeamsReason,
  projectsService,
} from "../service";

const mockWithDb = withDb as unknown as Mock;
const mockWithDbTx = (withDb as unknown as { tx: Mock }).tx;

describe("projectsService.findByTeam", () => {
  const TEST_TEAM_ID = "team-123";
  const TEST_ORG_ID = "org-456";

  const MOCK_PROJECT = {
    id: "project-1",
    name: "Test Project",
    organizationId: TEST_ORG_ID,
    createdAt: new Date("2024-01-01"),
    updatedAt: new Date("2024-01-02"),
    artifacts: [],
    teams: [
      {
        team: {
          id: TEST_TEAM_ID,
          name: "Test Team",
        },
      },
    ],
    owner: null,
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("calls Prisma with take: 3 and sortOrder/updatedAt ordering when limit is provided", async () => {
    const mockFindMany = vi.fn().mockResolvedValue([MOCK_PROJECT]);

    mockWithDb.mockImplementation((callback: (client: unknown) => unknown) => {
      const mockDb = {
        project: {
          findMany: mockFindMany,
        },
      };
      return callback(mockDb);
    });

    await projectsService.findByTeam(TEST_TEAM_ID, TEST_ORG_ID, { limit: 3 });

    expect(mockFindMany).toHaveBeenCalledWith({
      where: {
        organizationId: TEST_ORG_ID,
        AND: [sourceVisibleProjectWhere(TEST_ORG_ID)],
        teams: {
          some: { teamId: TEST_TEAM_ID },
        },
      },
      include: expect.any(Object),
      orderBy: [{ sortOrder: "asc" }, { updatedAt: "desc" }, { id: "asc" }],
      take: 3,
    });
  });

  it("calls Prisma without take and with sortOrder/updatedAt ordering when no limit provided", async () => {
    const mockFindMany = vi.fn().mockResolvedValue([MOCK_PROJECT]);

    mockWithDb.mockImplementation((callback: (client: unknown) => unknown) => {
      const mockDb = {
        project: {
          findMany: mockFindMany,
        },
      };
      return callback(mockDb);
    });

    await projectsService.findByTeam(TEST_TEAM_ID, TEST_ORG_ID);

    const callArgs = mockFindMany.mock.calls[0][0];

    expect(callArgs).toEqual({
      where: {
        organizationId: TEST_ORG_ID,
        AND: [sourceVisibleProjectWhere(TEST_ORG_ID)],
        teams: {
          some: { teamId: TEST_TEAM_ID },
        },
      },
      include: expect.any(Object),
      orderBy: [{ sortOrder: "asc" }, { updatedAt: "desc" }, { id: "asc" }],
    });

    expect(callArgs).not.toHaveProperty("take");
  });

  it("always includes multi-tenant WHERE clause with organizationId and teamId regardless of limit", async () => {
    const mockFindMany = vi.fn().mockResolvedValue([MOCK_PROJECT]);

    mockWithDb.mockImplementation((callback: (client: unknown) => unknown) => {
      const mockDb = {
        project: {
          findMany: mockFindMany,
        },
      };
      return callback(mockDb);
    });

    await projectsService.findByTeam(TEST_TEAM_ID, TEST_ORG_ID, { limit: 5 });

    expect(mockFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          organizationId: TEST_ORG_ID,
          teams: { some: { teamId: TEST_TEAM_ID } },
        }),
      })
    );

    mockFindMany.mockClear();

    await projectsService.findByTeam(TEST_TEAM_ID, TEST_ORG_ID);

    expect(mockFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          organizationId: TEST_ORG_ID,
          teams: { some: { teamId: TEST_TEAM_ID } },
        }),
      })
    );
  });

  it("applies status inclusion filters when provided", async () => {
    const mockFindMany = vi.fn().mockResolvedValue([MOCK_PROJECT]);

    mockWithDb.mockImplementation((callback: (client: unknown) => unknown) => {
      const mockDb = {
        project: {
          findMany: mockFindMany,
        },
      };
      return callback(mockDb);
    });

    await projectsService.findByTeam(TEST_TEAM_ID, TEST_ORG_ID, {
      status: [ProjectStatus.Archived],
    });

    expect(mockFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: { in: [ProjectStatus.Archived] },
        }),
      })
    );
  });

  it("applies status exclusion filters when provided", async () => {
    const mockFindMany = vi.fn().mockResolvedValue([MOCK_PROJECT]);

    mockWithDb.mockImplementation((callback: (client: unknown) => unknown) => {
      const mockDb = {
        project: {
          findMany: mockFindMany,
        },
      };
      return callback(mockDb);
    });

    await projectsService.findByTeam(TEST_TEAM_ID, TEST_ORG_ID, {
      excludeStatus: [ProjectStatus.Archived],
    });

    expect(mockFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: { notIn: [ProjectStatus.Archived] },
        }),
      })
    );
  });

  it("selects only the completion population's artifacts for completionPercentage", async () => {
    const mockFindMany = vi.fn().mockResolvedValue([MOCK_PROJECT]);

    mockWithDb.mockImplementation((callback: (client: unknown) => unknown) => {
      const mockDb = {
        project: {
          findMany: mockFindMany,
        },
      };
      return callback(mockDb);
    });

    await projectsService.findByTeam(TEST_TEAM_ID, TEST_ORG_ID);

    expect(mockFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          artifacts: expect.objectContaining({
            where: { type: PROJECT_COMPLETION_ARTIFACT_TYPE },
          }),
        }),
      })
    );
  });

  it("serializes an empty population as completionPercentage 0 + completionPopulationEmpty true", async () => {
    const mockFindMany = vi
      .fn()
      .mockResolvedValue([{ ...MOCK_PROJECT, artifacts: [] }]);

    mockWithDb.mockImplementation((callback: (client: unknown) => unknown) => {
      const mockDb = { project: { findMany: mockFindMany } };
      return callback(mockDb);
    });

    const [project] = await projectsService.findByTeam(
      TEST_TEAM_ID,
      TEST_ORG_ID
    );

    expect(project.completionPercentage).toBe(0);
    expect(project.completionPopulationEmpty).toBe(true);
  });

  it("omits completionPopulationEmpty for a non-empty population", async () => {
    const mockFindMany = vi.fn().mockResolvedValue([
      {
        ...MOCK_PROJECT,
        artifacts: [{ status: DocumentStatus.Draft, subtype: null }],
      },
    ]);

    mockWithDb.mockImplementation((callback: (client: unknown) => unknown) => {
      const mockDb = { project: { findMany: mockFindMany } };
      return callback(mockDb);
    });

    const [project] = await projectsService.findByTeam(
      TEST_TEAM_ID,
      TEST_ORG_ID
    );

    expect(typeof project.completionPercentage).toBe("number");
    expect("completionPopulationEmpty" in project).toBe(false);
  });
});

describe("projectsService.update", () => {
  const PROJECT_ID = "project-1";
  const ORG_ID = "org-456";
  const TEAM_A = "team-a";
  const TEAM_B = "team-b";
  const TEAM_C = "team-c";
  const FOREIGN_TEAM = "team-in-another-org";

  const UPDATED_PROJECT = {
    id: PROJECT_ID,
    organizationId: ORG_ID,
    name: "Renamed",
    slug: "PRO-1",
    description: null,
    assigneeId: null,
    status: ProjectStatus.InProgress,
    priority: null,
    updatedAt: new Date("2026-08-14T00:00:00.000Z"),
  };

  const PREVIOUS_FIELDS = {
    status: ProjectStatus.NotStarted,
    priority: "LOW",
  };

  let projectUpdate: Mock;
  let projectTeamDeleteMany: Mock;
  let projectTeamCreateMany: Mock;
  let teamFindMany: Mock;
  let projectTeamRows: Set<string>;
  let lockedBeforeImage: Mock;

  beforeEach(() => {
    vi.clearAllMocks();
    mockWithDb.mockImplementation((callback: (client: unknown) => unknown) =>
      callback({
        projectTeam: {
          findFirst: vi.fn(async () => ({ teamId: TEAM_C })),
        },
      })
    );
    projectUpdate = vi.fn().mockResolvedValue(UPDATED_PROJECT);
    projectTeamRows = new Set([TEAM_A, TEAM_B]);
    projectTeamDeleteMany = vi.fn().mockImplementation(() => {
      const count = projectTeamRows.size;
      projectTeamRows.clear();
      return Promise.resolve({ count });
    });
    projectTeamCreateMany = vi
      .fn()
      .mockImplementation(({ data }: { data: Array<{ teamId: string }> }) => {
        const pairs = new Set(data.map((row) => row.teamId));
        if (pairs.size !== data.length) {
          return Promise.reject(
            new Error(
              "Unique constraint failed on the fields: (`project_id`,`team_id`)"
            )
          );
        }
        for (const row of data) {
          projectTeamRows.add(row.teamId);
        }
        return Promise.resolve({ count: data.length });
      });
    teamFindMany = vi
      .fn()
      .mockImplementation(({ where }: { where: { id: { in: string[] } } }) =>
        Promise.resolve(where.id.in.map((id) => ({ id })))
      );
    lockedBeforeImage = vi.fn().mockResolvedValue([PREVIOUS_FIELDS]);
    mockWithDbTx.mockImplementation((callback: (client: unknown) => unknown) =>
      callback({
        $queryRaw: lockedBeforeImage,
        project: { update: projectUpdate },
        team: { findMany: teamFindMany },
        projectTeam: {
          deleteMany: projectTeamDeleteMany,
          createMany: projectTeamCreateMany,
        },
      })
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("keeps teamIds out of the Prisma update payload and syncs the team rows", async () => {
    await projectsService.update(PROJECT_ID, ORG_ID, {
      name: "Renamed",
      teamIds: [TEAM_A],
    });

    expect(projectUpdate).toHaveBeenCalledWith({
      where: { id: PROJECT_ID, organizationId: ORG_ID },
      data: { name: "Renamed" },
    });
    expect(projectTeamDeleteMany).toHaveBeenCalledWith({
      where: { projectId: PROJECT_ID },
    });
    expect(projectTeamCreateMany).toHaveBeenCalledWith({
      data: [{ projectId: PROJECT_ID, teamId: TEAM_A }],
      skipDuplicates: true,
    });
    expect(indexAfterCommit).toHaveBeenCalledWith(
      expect.objectContaining({ entityId: PROJECT_ID, teamId: TEAM_A })
    );
  });

  it("attaches a third team without dropping the two the project already had", async () => {
    teamFindMany.mockResolvedValue([
      { id: TEAM_A },
      { id: TEAM_B },
      { id: TEAM_C },
    ]);

    await projectsService.update(PROJECT_ID, ORG_ID, {
      teamIds: [TEAM_A, TEAM_B, TEAM_C],
    });

    expect(projectTeamCreateMany).toHaveBeenCalledWith({
      data: [
        { projectId: PROJECT_ID, teamId: TEAM_A },
        { projectId: PROJECT_ID, teamId: TEAM_B },
        { projectId: PROJECT_ID, teamId: TEAM_C },
      ],
      skipDuplicates: true,
    });
    expect([...projectTeamRows].sort()).toEqual([TEAM_A, TEAM_B, TEAM_C]);
  });

  it("refuses the whole three-team attach when one team belongs to another organization", async () => {
    teamFindMany.mockResolvedValue([{ id: TEAM_A }, { id: TEAM_B }]);

    const error = await settledValue(() =>
      projectsService.update(PROJECT_ID, ORG_ID, {
        teamIds: [TEAM_A, TEAM_B, FOREIGN_TEAM],
      })
    );

    expect(error).toBeInstanceOf(InvalidProjectTeamsError);
    expect(teamFindMany).toHaveBeenCalledWith({
      where: {
        id: { in: [TEAM_A, TEAM_B, FOREIGN_TEAM] },
        organizationId: ORG_ID,
      },
      select: { id: true },
    });
    expect(projectTeamDeleteMany).not.toHaveBeenCalled();
    expect(projectTeamCreateMany).not.toHaveBeenCalled();
    expect(indexAfterCommit).not.toHaveBeenCalled();
    expect([...projectTeamRows].sort()).toEqual([TEAM_A, TEAM_B]);
  });

  it("leaves the team rows alone and re-reads the projected team when teamIds is absent", async () => {
    const findFirst = vi.fn().mockResolvedValue({ teamId: TEAM_B });
    mockWithDb.mockImplementation((callback: (client: unknown) => unknown) =>
      callback({ projectTeam: { findFirst } })
    );

    await projectsService.update(PROJECT_ID, ORG_ID, {
      status: ProjectStatus.Completed,
    });
    await waitUntil.mock.calls[0]?.[0];

    expect(projectUpdate).toHaveBeenCalledWith({
      where: { id: PROJECT_ID, organizationId: ORG_ID },
      data: { status: ProjectStatus.Completed },
    });
    expect(projectTeamDeleteMany).not.toHaveBeenCalled();
    expect(projectTeamCreateMany).not.toHaveBeenCalled();
    expect(indexAfterCommit).toHaveBeenCalledWith(
      expect.objectContaining({ entityId: PROJECT_ID, teamId: TEAM_B })
    );
  });

  it("rejects the whole update when a requested team belongs to another organization", async () => {
    teamFindMany.mockResolvedValue([{ id: TEAM_A }]);

    const error = await settledValue(() =>
      projectsService.update(PROJECT_ID, ORG_ID, {
        teamIds: [TEAM_A, FOREIGN_TEAM],
      })
    );
    expect(error).toBeInstanceOf(InvalidProjectTeamsError);
    expect((error as InvalidProjectTeamsError).reason).toBe(
      InvalidProjectTeamsReason.Unresolved
    );

    expect(teamFindMany).toHaveBeenCalledWith({
      where: { id: { in: [TEAM_A, FOREIGN_TEAM] }, organizationId: ORG_ID },
      select: { id: true },
    });
    expect(projectTeamDeleteMany).not.toHaveBeenCalled();
    expect(projectTeamCreateMany).not.toHaveBeenCalled();
    expect(indexAfterCommit).not.toHaveBeenCalled();
  });

  it("does not resolve or attach any team when every requested team is foreign", async () => {
    teamFindMany.mockResolvedValue([]);

    const error = await settledValue(() =>
      projectsService.update(PROJECT_ID, ORG_ID, { teamIds: [FOREIGN_TEAM] })
    );
    expect(error).toBeInstanceOf(InvalidProjectTeamsError);
    expect((error as InvalidProjectTeamsError).reason).toBe(
      InvalidProjectTeamsReason.Unresolved
    );

    expect(projectTeamCreateMany).not.toHaveBeenCalled();
    expect(indexAfterCommit).not.toHaveBeenCalled();
  });

  it("dedupes a repeated teamId into a single membership instead of failing the write", async () => {
    await expect(
      projectsService.update(PROJECT_ID, ORG_ID, {
        teamIds: [TEAM_A, TEAM_A],
      })
    ).resolves.toEqual(
      Result.ok({ project: UPDATED_PROJECT, previous: PREVIOUS_FIELDS })
    );

    expect(projectTeamCreateMany).toHaveBeenCalledWith({
      data: [{ projectId: PROJECT_ID, teamId: TEAM_A }],
      skipDuplicates: true,
    });
    expect(indexAfterCommit).toHaveBeenCalledWith(
      expect.objectContaining({ entityId: PROJECT_ID, teamId: TEAM_A })
    );
  });

  it("rejects a teamIds array over the cap before issuing any write", async () => {
    const overCap = Array.from(
      { length: MAX_PROJECT_TEAMS + 1 },
      (_, i) => `team-${i}`
    );

    const error = await settledValue(() =>
      projectsService.update(PROJECT_ID, ORG_ID, { teamIds: overCap })
    );
    expect(error).toBeInstanceOf(InvalidProjectTeamsError);
    expect((error as InvalidProjectTeamsError).reason).toBe(
      InvalidProjectTeamsReason.OverCap
    );

    expect(teamFindMany).not.toHaveBeenCalled();
    expect(projectTeamDeleteMany).not.toHaveBeenCalled();
    expect(projectTeamCreateMany).not.toHaveBeenCalled();
  });

  it("rejects create when a requested team belongs to another organization", async () => {
    const projectCreate = vi.fn().mockResolvedValue(UPDATED_PROJECT);
    const createTeamFindMany = vi.fn().mockResolvedValue([]);
    const createTeamRows = vi.fn().mockResolvedValue({ count: 1 });
    mockWithDbTx.mockImplementation((callback: (client: unknown) => unknown) =>
      callback({
        project: { create: projectCreate },
        team: { findMany: createTeamFindMany },
        projectTeam: { createMany: createTeamRows },
      })
    );

    const error = await settledValue(() =>
      projectsService.create(ORG_ID, "user-1", {
        name: "New",
        teamIds: [FOREIGN_TEAM],
      })
    );
    expect(error).toBeInstanceOf(InvalidProjectTeamsError);
    expect((error as InvalidProjectTeamsError).reason).toBe(
      InvalidProjectTeamsReason.Unresolved
    );

    expect(createTeamFindMany).toHaveBeenCalledWith({
      where: { id: { in: [FOREIGN_TEAM] }, organizationId: ORG_ID },
      select: { id: true },
    });
    expect(createTeamRows).not.toHaveBeenCalled();
    expect(indexAfterCommit).not.toHaveBeenCalled();
  });

  it("rejects create over the cap with the over-cap reason and no team lookup", async () => {
    const projectCreate = vi.fn().mockResolvedValue(UPDATED_PROJECT);
    const createTeamFindMany = vi.fn().mockResolvedValue([]);
    const createTeamRows = vi.fn().mockResolvedValue({ count: 1 });
    mockWithDbTx.mockImplementation((callback: (client: unknown) => unknown) =>
      callback({
        project: { create: projectCreate },
        team: { findMany: createTeamFindMany },
        projectTeam: { createMany: createTeamRows },
      })
    );
    const overCap = Array.from(
      { length: MAX_PROJECT_TEAMS + 1 },
      (_, i) => `team-${i}`
    );

    const error = await settledValue(() =>
      projectsService.create(ORG_ID, "user-1", {
        name: "New",
        teamIds: overCap,
      })
    );

    expect(error).toBeInstanceOf(InvalidProjectTeamsError);
    expect((error as InvalidProjectTeamsError).reason).toBe(
      InvalidProjectTeamsReason.OverCap
    );
    expect((error as InvalidProjectTeamsError).message).toBe(
      PROJECT_TEAM_CAP_MESSAGE
    );
    expect(createTeamFindMany).not.toHaveBeenCalled();
    expect(createTeamRows).not.toHaveBeenCalled();
  });

  it("returns a before-image read under FOR UPDATE in the same transaction as the write", async () => {
    const result = await projectsService.update(PROJECT_ID, ORG_ID, {
      status: ProjectStatus.InProgress,
    });

    expect(result).toEqual(
      Result.ok({ project: UPDATED_PROJECT, previous: PREVIOUS_FIELDS })
    );

    expect(lockedBeforeImage).toHaveBeenCalledTimes(1);
    const sql = lockedBeforeImage.mock.calls[0][0].join("");
    expect(sql).toContain("FOR UPDATE");
    expect(sql).toContain("projects");

    expect(lockedBeforeImage.mock.invocationCallOrder[0]).toBeLessThan(
      projectUpdate.mock.invocationCallOrder[0]
    );
  });

  it("reports no before-image when the locked row does not exist", async () => {
    lockedBeforeImage.mockResolvedValue([]);

    const result = await projectsService.update(PROJECT_ID, ORG_ID, {
      status: ProjectStatus.InProgress,
    });

    expect(result).toMatchObject({ ok: true, value: { previous: null } });
  });

  it("clears every team row without a createMany for an empty teamIds", async () => {
    await projectsService.update(PROJECT_ID, ORG_ID, { teamIds: [] });

    expect(projectUpdate).toHaveBeenCalledWith({
      where: { id: PROJECT_ID, organizationId: ORG_ID },
      data: {},
    });
    expect(projectTeamDeleteMany).toHaveBeenCalledWith({
      where: { projectId: PROJECT_ID },
    });
    expect(projectTeamCreateMany).not.toHaveBeenCalled();
    expect(indexAfterCommit).toHaveBeenCalledWith(
      expect.objectContaining({ entityId: PROJECT_ID, teamId: null })
    );
  });
});

function settledValue(call: () => Promise<unknown>): Promise<unknown> {
  return call().then(
    (value) => value,
    (caught: unknown) => caught
  );
}

describe("projectsService list ordering is total (ISS-9780)", () => {
  const ORG_ID = "org-456";
  const TIED_AT = new Date("2026-09-01T00:00:00.000Z");

  function tiedProjects() {
    return ["project-d", "project-b", "project-a", "project-c"].map((id) => ({
      id,
      name: `Project ${id}`,
      organizationId: ORG_ID,
      sortOrder: 0,
      createdAt: TIED_AT,
      updatedAt: TIED_AT,
      artifacts: [],
      teams: [],
      owner: null,
    }));
  }

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("serves findByOrganization in the same order twice when every row is tied", async () => {
    const findMany = createHostileOrderedFindMany(tiedProjects());
    mockWithDb.mockImplementation((callback: (client: unknown) => unknown) =>
      callback({ project: { findMany } })
    );

    const first = await projectsService.findByOrganization(ORG_ID);
    const second = await projectsService.findByOrganization(ORG_ID);

    expect(first.map((project) => project.id)).toEqual(
      second.map((project) => project.id)
    );
    expect(first).toHaveLength(4);
  });

  it("serves findByTeam in the same order twice when every row is tied", async () => {
    const findMany = createHostileOrderedFindMany(tiedProjects());
    mockWithDb.mockImplementation((callback: (client: unknown) => unknown) =>
      callback({ project: { findMany } })
    );

    const first = await projectsService.findByTeam("team-123", ORG_ID);
    const second = await projectsService.findByTeam("team-123", ORG_ID);

    expect(first.map((project) => project.id)).toEqual(
      second.map((project) => project.id)
    );
    expect(first).toHaveLength(4);
  });
});

describe("projectsService.create priority", () => {
  const ORG_ID = "org-9441";
  const TEAM_ID = "team-9441";

  const CREATED_PROJECT = {
    id: "project-9441",
    organizationId: ORG_ID,
    name: "Unprioritized",
    slug: "PRO-9441",
    description: null,
    assigneeId: null,
    status: ProjectStatus.NotStarted,
    priority: null,
    updatedAt: new Date("2026-09-17T00:00:00.000Z"),
  };

  it("writes no priority column and projects null when the caller omits one", async () => {
    const projectCreate = vi.fn().mockResolvedValue(CREATED_PROJECT);
    mockWithDbTx.mockImplementation((callback: (client: unknown) => unknown) =>
      callback({
        project: { create: projectCreate },
        team: { findMany: vi.fn().mockResolvedValue([{ id: TEAM_ID }]) },
        projectTeam: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
      })
    );

    await projectsService.create(ORG_ID, "user-1", {
      name: "Unprioritized",
      teamIds: [TEAM_ID],
    });

    const { data } = projectCreate.mock.calls[0][0] as {
      data: Record<string, unknown>;
    };
    expect("priority" in data).toBe(false);
    expect(indexAfterCommit).toHaveBeenCalledWith(
      expect.objectContaining({ entityId: CREATED_PROJECT.id, priority: null })
    );
  });
});

it("does not fetch or duplicate a 1000-item provider snapshot on ordinary Project reads", async () => {
  const projectId = "01900000-0000-7000-8000-000000000001";
  const rawItems = Array.from({ length: 1000 }, (_, index) => ({
    id: `ITEM${index}`,
    content: { body: "body".repeat(1000) },
  }));
  const findUnique = vi.fn().mockResolvedValue({
    id: projectId,
    name: "Delivery",
    organizationId: "org",
    settings: {},
    artifacts: [],
    teams: [],
    githubProjectMirror: {
      host: "github.com",
      nodeId: "P1",
      ownerId: "O1",
      url: "https://github.com/orgs/closedloop-ai/projects/1",
      state: GitHubIssueSyncState.Current,
      source: {
        items: { nodes: rawItems },
        readme: "# Full provider readme",
      },
    },
  });
  mockWithDb.mockImplementation((fn: (db: unknown) => unknown) =>
    fn({ project: { findUnique } })
  );
  const result = await projectsService.findById(projectId, "org");
  const selection = findUnique.mock.calls[0][0].include.githubProjectMirror;
  expect(selection).toEqual({
    select: { host: true, nodeId: true, ownerId: true, url: true, state: true },
  });
  expect(result?.githubSource).not.toHaveProperty("providerMetadata");
  expect(JSON.stringify(result)).not.toContain("ITEM0");
  expect(JSON.stringify(result).length).toBeLessThan(2000);
});
