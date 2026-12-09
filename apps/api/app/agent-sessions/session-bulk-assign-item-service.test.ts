import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  BATCH_ITEM_APPLIED_STATUS,
  BatchItemAppliedOutcome,
  BatchItemFailureCode,
  BatchItemFailureStatus,
} from "@repo/api/src/types/batch-mutation-result";
import { Status } from "@repo/api/src/types/result";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BulkAssignSessionsInput } from "./session-write-service";
import { AgentSessionBulkAssignField } from "./write-contract";

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG_ID = "11111111-1111-4111-8111-111111111112";
const PROJECT_ID = "33333333-3333-4333-8333-333333333331";
const SESSION_A = "55555555-5555-4555-8555-555555555551";
const SESSION_B = "55555555-5555-4555-8555-555555555552";
const FOREIGN_SESSION = "55555555-5555-4555-8555-555555555553";
const DELETED_SESSION = "55555555-5555-4555-8555-555555555554";
const NON_SESSION_ARTIFACT = "55555555-5555-4555-8555-555555555555";
type WhereShape = Record<string, unknown>;
type FakeArtifact = {
  organizationId: string;
  type: string;
};

const mocks = vi.hoisted(() => ({
  artifacts: new Map<string, { organizationId: string; type: string }>(),
  callOrder: [] as string[],
  commitBulkAssignment: vi.fn(),
  bulkAssignSessions: vi.fn(),
  artifactFindMany: vi.fn(),
  sessionDetailFindMany: vi.fn(),
}));

vi.mock("@repo/database", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@repo/database")>()),
  withDb: vi.fn((callback: (db: unknown) => unknown) =>
    callback({
      artifact: { findMany: mocks.artifactFindMany },
      sessionDetail: { findMany: mocks.sessionDetailFindMany },
    })
  ),
}));

vi.mock("./session-write-service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./session-write-service")>()),
  sessionWriteService: {
    commitBulkAssignment: mocks.commitBulkAssignment,
    bulkAssignSessions: mocks.bulkAssignSessions,
  },
}));

import { sessionBulkAssignItemService } from "./session-bulk-assign-item-service";

function inScope(row: FakeArtifact, scope: WhereShape): boolean {
  return (
    (scope.organizationId === undefined ||
      row.organizationId === scope.organizationId) &&
    (scope.type === undefined || row.type === scope.type)
  );
}

function idsIn(clause: unknown): string[] {
  return (clause as { in: string[] }).in;
}

function input(
  field: AgentSessionBulkAssignField,
  sessionIds: string[]
): BulkAssignSessionsInput {
  return {
    organizationId: ORG_ID,
    sessionIds,
    field,
    value: field === AgentSessionBulkAssignField.Project ? PROJECT_ID : null,
  };
}

function refused(id: string) {
  return {
    id,
    status: BatchItemFailureStatus.FailedDependency,
    code: BatchItemFailureCode.BatchRefused,
    message: expect.any(String),
  };
}

function notFound(id: string) {
  return {
    id,
    status: BatchItemFailureStatus.NotFound,
    code: BatchItemFailureCode.ArtifactsNotFound,
    message: expect.any(String),
  };
}

async function itemsById(request: BulkAssignSessionsInput) {
  const result = await sessionBulkAssignItemService.bulkAssign(request);
  if (!result.ok) {
    throw new Error(`bulkAssign returned an envelope error ${result.error}`);
  }
  return Object.fromEntries(result.value.results);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.callOrder = [];
  mocks.artifacts = new Map([
    [SESSION_A, { organizationId: ORG_ID, type: ArtifactType.Session }],
    [SESSION_B, { organizationId: ORG_ID, type: ArtifactType.Session }],
    [
      FOREIGN_SESSION,
      { organizationId: OTHER_ORG_ID, type: ArtifactType.Session },
    ],
    [
      NON_SESSION_ARTIFACT,
      { organizationId: ORG_ID, type: ArtifactType.Document },
    ],
  ]);
  mocks.commitBulkAssignment.mockImplementation(() => {
    mocks.callOrder.push("write");
    return Promise.resolve({ ok: false, error: Status.NotFound });
  });
  mocks.bulkAssignSessions.mockRejectedValue(
    new Error("post-commit row read failed")
  );
  mocks.artifactFindMany.mockImplementation(
    ({ where }: { where: WhereShape }) => {
      mocks.callOrder.push("artifact-read");
      return Promise.resolve(
        idsIn(where.id)
          .filter((id) => {
            const row = mocks.artifacts.get(id);
            return row !== undefined && inScope(row, where);
          })
          .map((id) => ({ id }))
      );
    }
  );
  mocks.sessionDetailFindMany.mockRejectedValue(
    new Error("bulk-assign labelling read session_detail")
  );
});

describe("sessionBulkAssignItemService.bulkAssign (ISS-9464)", () => {
  it("reports every distinct id applied from the committed write alone and never issues the labelling read", async () => {
    mocks.commitBulkAssignment.mockResolvedValue({
      ok: true,
      value: { count: 2, changes: [] },
    });
    const request = input(AgentSessionBulkAssignField.Project, [
      SESSION_B,
      SESSION_A,
      SESSION_B,
    ]);

    await expect(itemsById(request)).resolves.toEqual({
      [SESSION_A]: { id: SESSION_A, status: BATCH_ITEM_APPLIED_STATUS },
      [SESSION_B]: { id: SESSION_B, status: BATCH_ITEM_APPLIED_STATUS },
    });
    expect(mocks.commitBulkAssignment).toHaveBeenCalledWith(request, undefined);
    expect(mocks.bulkAssignSessions).not.toHaveBeenCalled();
    expect(mocks.artifactFindMany).not.toHaveBeenCalled();
    expect(mocks.sessionDetailFindMany).not.toHaveBeenCalled();
  });

  it("reports which locked project assignments were removed by the clear", async () => {
    mocks.commitBulkAssignment.mockResolvedValue({
      ok: true,
      value: {
        count: 2,
        changes: [
          { artifactId: SESSION_A, before: PROJECT_ID, after: null },
          { artifactId: SESSION_B, before: null, after: null },
        ],
      },
    });
    const request = {
      ...input(AgentSessionBulkAssignField.Project, [SESSION_A, SESSION_B]),
      value: null,
    };

    await expect(itemsById(request)).resolves.toEqual({
      [SESSION_A]: {
        id: SESSION_A,
        status: BATCH_ITEM_APPLIED_STATUS,
        outcome: BatchItemAppliedOutcome.Removed,
        priorProjectId: PROJECT_ID,
      },
      [SESSION_B]: {
        id: SESSION_B,
        status: BATCH_ITEM_APPLIED_STATUS,
        outcome: BatchItemAppliedOutcome.NotPresent,
      },
    });
    expect(mocks.artifactFindMany).not.toHaveBeenCalled();
  });

  it("labels a refused PROJECT set after the write returns: unreachable ids not found, the rest refused", async () => {
    const items = await itemsById(
      input(AgentSessionBulkAssignField.Project, [
        SESSION_A,
        FOREIGN_SESSION,
        DELETED_SESSION,
        NON_SESSION_ARTIFACT,
        SESSION_B,
      ])
    );

    expect(items).toEqual({
      [SESSION_A]: refused(SESSION_A),
      [FOREIGN_SESSION]: notFound(FOREIGN_SESSION),
      [DELETED_SESSION]: notFound(DELETED_SESSION),
      [NON_SESSION_ARTIFACT]: notFound(NON_SESSION_ARTIFACT),
      [SESSION_B]: refused(SESSION_B),
    });
    expect(mocks.callOrder).toEqual(["write", "artifact-read"]);
  });

  it("passes a target refusal through as an envelope error without reading", async () => {
    mocks.commitBulkAssignment.mockResolvedValue({
      ok: false,
      error: Status.BadRequest,
    });

    await expect(
      sessionBulkAssignItemService.bulkAssign(
        input(AgentSessionBulkAssignField.Project, [SESSION_A])
      )
    ).resolves.toEqual({ ok: false, error: Status.BadRequest });
    expect(mocks.artifactFindMany).not.toHaveBeenCalled();
    expect(mocks.sessionDetailFindMany).not.toHaveBeenCalled();
  });
});
