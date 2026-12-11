import { AuditAction, AuditObjectType } from "@repo/api/src/types/audit";
import { Priority } from "@repo/api/src/types/common";
import { NUL_CHARACTER as NUL } from "@repo/api/src/types/postgres-text";
import { ProjectErrorCode, ProjectStatus } from "@repo/api/src/types/project";
import {
  ProjectFieldMutationErrorCode,
  staleProjectNameConflict,
} from "@repo/api/src/types/project-field-mutation";
import { Result, Status } from "@repo/api/src/types/result";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { dispatchOwnershipNotification } from "@/lib/ownership-notifications";

const PROJECT_UUID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const VALID_TEAM_UUID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const FOREIGN_USER_UUID = "ffffffff-ffff-4fff-8fff-ffffffffffff";
const SERVICE_REFUSAL_MESSAGE = "refusal carried by the service result";
const ORG_TEAM_A = {
  id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  name: "Alpha Team",
};
const ORG_TEAM_B = {
  id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  name: "Beta Team",
};
const ORG_TEAMS = [ORG_TEAM_A, ORG_TEAM_B];

const MOCK_PROJECT = {
  id: PROJECT_UUID,
  name: "Existing Project",
  teams: [ORG_TEAM_A],
  assigneeId: null,
  customFields: [],
  tags: [],
  status: ProjectStatus.NotStarted,
  priority: Priority.Medium,
} as const;

function movedProject(
  over: Partial<{ status: ProjectStatus; priority: Priority | null }>
) {
  return { ...MOCK_PROJECT, ...over };
}

const PREVIOUS_FIELDS = {
  assigneeId: null,
  status: MOCK_PROJECT.status,
  priority: MOCK_PROJECT.priority,
};

function updateResult(project: {
  status: ProjectStatus;
  priority: Priority | null;
}) {
  return Result.ok({ project, previous: PREVIOUS_FIELDS });
}

const mocks = vi.hoisted(() => ({
  resolveProjectId: vi.fn(),
  findById: vi.fn(),
  update: vi.fn(),
  listTeamOptions: vi.fn(),
  customFieldsPreflightResponse: vi.fn(() => Promise.resolve(null)),
  mergeCustomFieldsIntoResponse: vi.fn(),
  dispatchAuditEvents: vi.fn(),
}));

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth:
    (handler: (...args: unknown[]) => Promise<Response>) =>
    (request: NextRequest, ctx: { params: Promise<unknown> }) =>
      handler(
        { user: { id: "user-1", organizationId: "org-1" } },
        request,
        ctx.params
      ),
}));

vi.mock("../service", async (importOriginal) => {
  const real = await importOriginal<typeof import("../service")>();
  return {
    ...real,
    projectsService: {
      findById: mocks.findById,
      update: mocks.update,
    },
  };
});

vi.mock("@/lib/identifier-utils", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/identifier-utils")>();
  return {
    ...real,
    resolveProjectId: mocks.resolveProjectId,
  };
});

vi.mock("../../custom-fields/route-helpers", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("../../custom-fields/route-helpers")
  >()),
  customFieldsPreflightResponse: mocks.customFieldsPreflightResponse,
  mergeCustomFieldsIntoResponse: mocks.mergeCustomFieldsIntoResponse,
}));

vi.mock("@/lib/ownership-notifications", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ownership-notifications")>()),
  dispatchOwnershipNotification: vi.fn(),
}));

vi.mock("@/app/audit/audit-emit-service", async (importOriginal) => {
  const real =
    await importOriginal<typeof import("@/app/audit/audit-emit-service")>();
  return { ...real, dispatchAuditEvents: mocks.dispatchAuditEvents };
});

vi.mock("@/app/teams/service", () => ({
  teamsService: {
    listTeamOptions: mocks.listTeamOptions,
  },
}));

import { ArtifactCustomFieldValueErrorKind } from "../../custom-fields/artifact-custom-field-value-contract";
import { CustomFieldsRefusedError } from "../../custom-fields/route-helpers";
import {
  InvalidProjectTeamsError,
  InvalidProjectTeamsReason,
} from "../service";
import { PUT } from "./route";

function routeCtx(id: string) {
  return { params: Promise.resolve({ id }) };
}

function putRequest(body: unknown) {
  return new NextRequest(`http://localhost:3002/projects/${PROJECT_UUID}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("PUT /projects/[id]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.resolveProjectId.mockResolvedValue(PROJECT_UUID);
    mocks.findById.mockResolvedValue(MOCK_PROJECT);
    mocks.update.mockResolvedValue(updateResult(MOCK_PROJECT));
    mocks.listTeamOptions.mockResolvedValue(ORG_TEAMS);
    mocks.mergeCustomFieldsIntoResponse.mockImplementation(
      async (project: unknown) => project
    );
  });

  it("dispatches ownership for a teamless project after its update succeeds", async () => {
    mocks.findById.mockResolvedValue({ ...MOCK_PROJECT, teams: [] });
    const response = await PUT(
      putRequest({ assigneeId: VALID_TEAM_UUID }),
      routeCtx(PROJECT_UUID)
    );
    expect(response.status).toBe(200);
    expect(dispatchOwnershipNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: PROJECT_UUID,
        previousAssigneeId: null,
        assigneeId: VALID_TEAM_UUID,
      })
    );
  });

  it("returns 400 with team list when teamIds is an empty array", async () => {
    const response = await PUT(
      putRequest({ teamIds: [] }),
      routeCtx(PROJECT_UUID)
    );
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.code).toBe(ProjectErrorCode.ProjectTeamRequired);
    expect(body.details.teams).toEqual(ORG_TEAMS);
    expect(body.error).toContain(ORG_TEAM_A.name);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("succeeds and omits teamIds from the update call when teamIds is not in the body", async () => {
    const response = await PUT(
      putRequest({ name: "Updated Name" }),
      routeCtx(PROJECT_UUID)
    );

    expect(response.status).toBe(200);
    expect(mocks.update).toHaveBeenCalledOnce();
    const updateArg = mocks.update.mock.calls[0][2] as Record<string, unknown>;
    expect("teamIds" in updateArg).toBe(false);
  });

  it("succeeds when teamIds contains a valid UUID", async () => {
    const response = await PUT(
      putRequest({ name: "Updated Name", teamIds: [VALID_TEAM_UUID] }),
      routeCtx(PROJECT_UUID)
    );

    expect(response.status).toBe(200);
    expect(mocks.update).toHaveBeenCalledWith(
      PROJECT_UUID,
      "org-1",
      expect.objectContaining({ teamIds: [VALID_TEAM_UUID] }),
      undefined,
      "user-1"
    );
  });

  it("returns 400 with team list when the service rejects because a team id does not resolve", async () => {
    mocks.update.mockRejectedValueOnce(
      new InvalidProjectTeamsError(
        "One or more teams were not found in this organization.",
        InvalidProjectTeamsReason.Unresolved
      )
    );

    const response = await PUT(
      putRequest({ teamIds: [VALID_TEAM_UUID] }),
      routeCtx(PROJECT_UUID)
    );
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.code).toBe(ProjectErrorCode.ProjectTeamRequired);
    expect(body.details.teams).toEqual(ORG_TEAMS);
  });

  it("maps a refused update to 400 with the service's message", async () => {
    mocks.update.mockResolvedValueOnce(
      Result.err({
        status: Status.BadRequest,
        message: SERVICE_REFUSAL_MESSAGE,
      })
    );

    const response = await PUT(
      putRequest({ assigneeId: FOREIGN_USER_UUID }),
      routeCtx(PROJECT_UUID)
    );
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.error).toBe(SERVICE_REFUSAL_MESSAGE);
  });

  it("maps a stale field guard to 409 with its code and details", async () => {
    const stale = staleProjectNameConflict({
      projectId: PROJECT_UUID,
      currentName: "Renamed elsewhere",
      expectedName: MOCK_PROJECT.name,
    });
    mocks.update.mockResolvedValueOnce(Result.err(stale));

    const response = await PUT(
      putRequest({ name: "Mine", expectedName: MOCK_PROJECT.name }),
      routeCtx(PROJECT_UUID)
    );

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      success: false,
      error: stale.message,
      code: ProjectFieldMutationErrorCode.StaleName,
      details: stale.details,
    });
    expect(mocks.update).toHaveBeenCalledWith(
      PROJECT_UUID,
      "org-1",
      {
        name: "Mine",
        expectedName: MOCK_PROJECT.name,
      },
      undefined,
      "user-1"
    );
  });

  it("returns 404 when the project slug does not resolve, before reading the body", async () => {
    mocks.resolveProjectId.mockResolvedValueOnce(null);

    const response = await PUT(
      putRequest({ teamIds: [] }),
      routeCtx("pro-999")
    );
    const body = await response.json();

    expect(response.status).toBe(404);
    expect(body.error).toContain("not found");
    expect(mocks.listTeamOptions).not.toHaveBeenCalled();
  });

  it("returns 400 from the team check when the id is UUID-shaped but teamIds is empty, before the existence check", async () => {
    mocks.resolveProjectId.mockResolvedValueOnce(PROJECT_UUID);

    const response = await PUT(
      putRequest({ teamIds: [] }),
      routeCtx(PROJECT_UUID)
    );
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.code).toBe(ProjectErrorCode.ProjectTeamRequired);
    expect(mocks.findById).not.toHaveBeenCalled();
  });
});

describe("PUT /projects/[id] audit receipt", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.resolveProjectId.mockResolvedValue(PROJECT_UUID);
    mocks.findById.mockResolvedValue(MOCK_PROJECT);
    mocks.update.mockResolvedValue(updateResult(MOCK_PROJECT));
    mocks.listTeamOptions.mockResolvedValue(ORG_TEAMS);
    mocks.mergeCustomFieldsIntoResponse.mockImplementation(
      async (project: unknown) => project
    );
  });

  function stageTransition(after: ReturnType<typeof movedProject>) {
    mocks.update.mockResolvedValue(updateResult(after));
  }

  it("emits project.status_changed when a project status moves", async () => {
    stageTransition(movedProject({ status: ProjectStatus.InProgress }));

    const response = await PUT(
      putRequest({ status: ProjectStatus.InProgress }),
      routeCtx(PROJECT_UUID)
    );

    expect(response.status).toBe(200);
    expect(mocks.dispatchAuditEvents).toHaveBeenCalledTimes(1);
    expect(mocks.dispatchAuditEvents).toHaveBeenCalledWith([
      {
        organizationId: "org-1",
        actor: { actorType: "user", actorId: "user-1" },
        action: AuditAction.ProjectStatusChanged,
        objectType: AuditObjectType.Project,
        objectId: PROJECT_UUID,
        detail: {
          from: ProjectStatus.NotStarted,
          to: ProjectStatus.InProgress,
        },
      },
    ]);
  });

  it("emits project.priority_changed when a project priority moves", async () => {
    stageTransition(movedProject({ priority: Priority.Urgent }));

    const response = await PUT(
      putRequest({ priority: Priority.Urgent }),
      routeCtx(PROJECT_UUID)
    );

    expect(response.status).toBe(200);
    expect(mocks.dispatchAuditEvents).toHaveBeenCalledWith([
      {
        organizationId: "org-1",
        actor: { actorType: "user", actorId: "user-1" },
        action: AuditAction.ProjectPriorityChanged,
        objectType: AuditObjectType.Project,
        objectId: PROJECT_UUID,
        detail: { from: Priority.Medium, to: Priority.Urgent },
      },
    ]);
  });

  it("emits nothing when the PUT changes neither audited field", async () => {
    mocks.findById.mockResolvedValue(MOCK_PROJECT);

    const response = await PUT(
      putRequest({ name: "Renamed" }),
      routeCtx(PROJECT_UUID)
    );

    expect(response.status).toBe(200);
    expect(mocks.dispatchAuditEvents).not.toHaveBeenCalled();
  });

  it("answers 400 and records no transition when a custom field is refused inside the write", async () => {
    mocks.update.mockRejectedValueOnce(
      new CustomFieldsRefusedError({
        kind: ArtifactCustomFieldValueErrorKind.InvalidValue,
        message: "bad custom field",
      })
    );

    const response = await PUT(
      putRequest({ status: ProjectStatus.InProgress }),
      routeCtx(PROJECT_UUID)
    );

    expect(response.status).toBe(400);
    expect(mocks.dispatchAuditEvents).not.toHaveBeenCalled();
  });

  it("404s and records nothing when the locked row yielded no before-image", async () => {
    mocks.update.mockResolvedValue(
      Result.ok({ project: MOCK_PROJECT, previous: null })
    );

    const response = await PUT(
      putRequest({ status: ProjectStatus.InProgress }),
      routeCtx(PROJECT_UUID)
    );

    expect(response.status).toBe(404);
    expect(mocks.dispatchAuditEvents).not.toHaveBeenCalled();
  });
});

const CLEARED_PROJECT = movedProject({ priority: null });

const REFUSED_PRIORITIES = [
  ["the search grammar's unset token", "NONE"],
  ["an empty string", ""],
  ["a lowercased member", "medium"],
  ["a number", 3],
  ["an object", {}],
] as const;

describe("PUT /projects/[id] priority", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.resolveProjectId.mockResolvedValue(PROJECT_UUID);
    mocks.findById.mockResolvedValue(MOCK_PROJECT);
    mocks.update.mockResolvedValue(updateResult(MOCK_PROJECT));
    mocks.listTeamOptions.mockResolvedValue(ORG_TEAMS);
    mocks.mergeCustomFieldsIntoResponse.mockImplementation(
      async (project: unknown) => project
    );
  });

  it("clears the priority and answers priority: null for an explicit null", async () => {
    mocks.findById.mockResolvedValue(CLEARED_PROJECT);
    mocks.update.mockResolvedValue(updateResult(CLEARED_PROJECT));

    const response = await PUT(
      putRequest({ priority: null }),
      routeCtx(PROJECT_UUID)
    );
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(mocks.update).toHaveBeenCalledWith(
      PROJECT_UUID,
      "org-1",
      expect.objectContaining({ priority: null }),
      undefined,
      "user-1"
    );
    expect(body.data.priority).toBeNull();
  });

  it("leaves the priority alone when the key is omitted", async () => {
    const response = await PUT(
      putRequest({ name: "Renamed" }),
      routeCtx(PROJECT_UUID)
    );

    expect(response.status).toBe(200);
    const updateArg = mocks.update.mock.calls[0][2] as Record<string, unknown>;
    expect("priority" in updateArg).toBe(false);
  });

  it.each(REFUSED_PRIORITIES)(
    "returns 400 and writes nothing for %s",
    async (_label, value) => {
      const response = await PUT(
        putRequest({ priority: value }),
        routeCtx(PROJECT_UUID)
      );

      expect(response.status).toBe(400);
      expect(mocks.update).not.toHaveBeenCalled();
    }
  );

  it("404s a clear on a project outside the caller's organization", async () => {
    mocks.resolveProjectId.mockResolvedValueOnce(null);

    const response = await PUT(
      putRequest({ priority: null }),
      routeCtx(PROJECT_UUID)
    );

    expect(response.status).toBe(404);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("emits one project.priority_changed carrying to: null", async () => {
    mocks.findById.mockResolvedValue(CLEARED_PROJECT);
    mocks.update.mockResolvedValue(
      Result.ok({
        project: CLEARED_PROJECT,
        previous: { status: MOCK_PROJECT.status, priority: Priority.High },
      })
    );

    const response = await PUT(
      putRequest({ priority: null }),
      routeCtx(PROJECT_UUID)
    );

    expect(response.status).toBe(200);
    expect(mocks.dispatchAuditEvents).toHaveBeenCalledTimes(1);
    expect(mocks.dispatchAuditEvents).toHaveBeenCalledWith([
      {
        organizationId: "org-1",
        actor: { actorType: "user", actorId: "user-1" },
        action: AuditAction.ProjectPriorityChanged,
        objectType: AuditObjectType.Project,
        objectId: PROJECT_UUID,
        detail: { from: Priority.High, to: null },
      },
    ]);
  });
});

describe("PUT /projects/[id] NUL in text fields", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.resolveProjectId.mockResolvedValue(PROJECT_UUID);
    mocks.findById.mockResolvedValue(MOCK_PROJECT);
    mocks.update.mockResolvedValue(updateResult(MOCK_PROJECT));
    mocks.mergeCustomFieldsIntoResponse.mockImplementation(
      async (project: unknown) => project
    );
  });

  it("strips a NUL from the name before the write", async () => {
    const response = await PUT(
      putRequest({ name: `a${NUL}b` }),
      routeCtx(PROJECT_UUID)
    );

    expect(response.status).toBe(200);
    expect(mocks.update).toHaveBeenCalledWith(
      PROJECT_UUID,
      "org-1",
      {
        name: "ab",
      },
      undefined,
      "user-1"
    );
  });

  it("forwards a name with no NUL byte for byte", async () => {
    const name = "Roadmap 🚀 — Q4 ";

    const response = await PUT(putRequest({ name }), routeCtx(PROJECT_UUID));

    expect(response.status).toBe(200);
    expect(mocks.update).toHaveBeenCalledWith(
      PROJECT_UUID,
      "org-1",
      { name },
      undefined,
      "user-1"
    );
  });
});
