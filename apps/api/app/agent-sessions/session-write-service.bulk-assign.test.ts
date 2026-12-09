import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  BATCH_ITEM_APPLIED_STATUS,
  BatchItemAppliedOutcome,
  type BatchItemResult,
} from "@repo/api/src/types/batch-mutation-result";
import { Status } from "@repo/api/src/types/result";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DELETED_SESSION,
  FOREIGN_PROJECT_ID,
  FOREIGN_SESSION,
  listRow,
  mocks,
  NON_SESSION_ARTIFACT,
  ORG_ID,
  OTHER_PROJECT_ID,
  PROJECT_ID,
  resetSessionWriteMocks,
  SESSION_A,
  SESSION_B,
  tx,
} from "@/__tests__/support/agent-sessions/session-write-service.test-mocks";
import { AgentSessionBulkAssignField } from "./write-contract";

vi.mock("@repo/database", () => ({
  SessionOrigin: { DESKTOP_SYNC: "DESKTOP_SYNC", LOOP: "LOOP" },
  Prisma: {
    sql: (strings: TemplateStringsArray, ...values: unknown[]) => ({
      strings: [...strings],
      values,
    }),
    join: (values: unknown[]) => ({ strings: [], values }),
  },
  withDb: Object.assign(
    vi.fn((callback: (db: typeof tx) => unknown) => callback(tx)),
    {
      tx: vi.fn(async (fn: (client: typeof tx) => Promise<unknown>) => {
        try {
          return await fn(tx);
        } catch (error) {
          mocks.txRolledBack = true;
          throw error;
        }
      }),
    }
  ),
}));

vi.mock("./service/list-by-artifact-ids", () => ({
  listSessionsByArtifactIds: mocks.listSessionsByArtifactIds,
}));

vi.mock("./service/advisory-locks", () => ({
  acquireSessionAdvisoryLocks: mocks.acquireSessionAdvisoryLocks,
}));

vi.mock("@/lib/slug-generator", () => ({
  generateSlug: mocks.generateSlug,
}));

import { sessionBulkAssignItemService } from "./session-bulk-assign-item-service";
import { sessionWriteService } from "./session-write-service";

beforeEach(resetSessionWriteMocks);

describe("bulkAssignSessions — authorization is per id (ISS-8649)", () => {
  it("assigns a project to a wholly-authorized set and reports every row", async () => {
    const result = await sessionWriteService.bulkAssignSessions({
      organizationId: ORG_ID,
      sessionIds: [SESSION_A, SESSION_B],
      field: AgentSessionBulkAssignField.Project,
      value: PROJECT_ID,
    });

    expect(result).toEqual({
      ok: true,
      value: {
        response: {
          field: AgentSessionBulkAssignField.Project,
          assignedCount: 2,
          sessions: [listRow(SESSION_A), listRow(SESSION_B)],
        },
        changes: [
          { artifactId: SESSION_A, before: null, after: PROJECT_ID },
          { artifactId: SESSION_B, before: null, after: PROJECT_ID },
        ],
      },
    });
    expect(mocks.txRolledBack).toBe(false);
    expect(mocks.artifactUpdateMany).toHaveBeenCalledWith({
      where: {
        id: { in: [SESSION_A, SESSION_B] },
        organizationId: ORG_ID,
        type: ArtifactType.Session,
      },
      data: { projectId: PROJECT_ID },
    });
  });

  it("reports the project each row actually LEFT, not a blanket null", async () => {
    mocks.projectIdBySession.set(SESSION_A, OTHER_PROJECT_ID);
    mocks.projectIdBySession.set(SESSION_B, null);

    const result = await sessionWriteService.commitBulkAssignment({
      organizationId: ORG_ID,
      sessionIds: [SESSION_A, SESSION_B],
      field: AgentSessionBulkAssignField.Project,
      value: PROJECT_ID,
    });

    expect(result).toMatchObject({
      ok: true,
      value: {
        changes: [
          {
            artifactId: SESSION_A,
            before: OTHER_PROJECT_ID,
            after: PROJECT_ID,
          },
          { artifactId: SESSION_B, before: null, after: PROJECT_ID },
        ],
      },
    });
  });

  it("refuses a set MIXING an authorized and a cross-org id, and rolls back", async () => {
    const result = await sessionWriteService.bulkAssignSessions({
      organizationId: ORG_ID,
      sessionIds: [SESSION_A, FOREIGN_SESSION],
      field: AgentSessionBulkAssignField.Project,
      value: PROJECT_ID,
    });

    expect(result).toEqual({ ok: false, error: Status.NotFound });
    expect(mocks.txRolledBack).toBe(true);
    expect(mocks.artifactUpdateMany.mock.calls[0][0].where).toMatchObject({
      organizationId: ORG_ID,
    });
  });

  it("refuses a set containing a row that no longer exists", async () => {
    const result = await sessionWriteService.bulkAssignSessions({
      organizationId: ORG_ID,
      sessionIds: [SESSION_A, DELETED_SESSION],
      field: AgentSessionBulkAssignField.Project,
      value: PROJECT_ID,
    });

    expect(result).toEqual({ ok: false, error: Status.NotFound });
    expect(mocks.txRolledBack).toBe(true);
  });

  it("refuses a same-org NON-SESSION artifact, and rolls back", async () => {
    const result = await sessionWriteService.bulkAssignSessions({
      organizationId: ORG_ID,
      sessionIds: [SESSION_A, NON_SESSION_ARTIFACT],
      field: AgentSessionBulkAssignField.Project,
      value: PROJECT_ID,
    });

    expect(result).toEqual({ ok: false, error: Status.NotFound });
    expect(mocks.txRolledBack).toBe(true);
  });

  it("refuses a cross-org TARGET project and writes nothing", async () => {
    const result = await sessionWriteService.bulkAssignSessions({
      organizationId: ORG_ID,
      sessionIds: [SESSION_A],
      field: AgentSessionBulkAssignField.Project,
      value: FOREIGN_PROJECT_ID,
    });

    expect(result).toEqual({ ok: false, error: Status.BadRequest });
    expect(mocks.artifactUpdateMany).not.toHaveBeenCalled();
  });

  it("unassigns on a null value", async () => {
    const result = await sessionWriteService.bulkAssignSessions({
      organizationId: ORG_ID,
      sessionIds: [SESSION_A],
      field: AgentSessionBulkAssignField.Project,
      value: null,
    });

    expect(result.ok).toBe(true);
    expect(mocks.artifactUpdateMany.mock.calls[0][0].data).toEqual({
      projectId: null,
    });
  });

  it("reports B after a session seen in A moves to B and is then cleared", async () => {
    mocks.projectOrgById.set(OTHER_PROJECT_ID, ORG_ID);
    mocks.projectIdBySession.set(SESSION_A, PROJECT_ID);
    const move = await sessionWriteService.commitBulkAssignment({
      organizationId: ORG_ID,
      sessionIds: [SESSION_A],
      field: AgentSessionBulkAssignField.Project,
      value: OTHER_PROJECT_ID,
    });
    expect(move).toMatchObject({
      ok: true,
      value: {
        changes: [
          {
            artifactId: SESSION_A,
            before: PROJECT_ID,
            after: OTHER_PROJECT_ID,
          },
        ],
      },
    });
    mocks.projectIdBySession.set(SESSION_A, OTHER_PROJECT_ID);

    const clear = await sessionBulkAssignItemService.bulkAssign({
      organizationId: ORG_ID,
      sessionIds: [SESSION_A, SESSION_B],
      field: AgentSessionBulkAssignField.Project,
      value: null,
    });

    if (!clear.ok) {
      throw new Error("Expected the clear to commit");
    }
    expect(clear.value.results).toEqual(
      new Map<string, BatchItemResult>([
        [
          SESSION_A,
          {
            id: SESSION_A,
            status: BATCH_ITEM_APPLIED_STATUS,
            outcome: BatchItemAppliedOutcome.Removed,
            priorProjectId: OTHER_PROJECT_ID,
          },
        ],
        [
          SESSION_B,
          {
            id: SESSION_B,
            status: BATCH_ITEM_APPLIED_STATUS,
            outcome: BatchItemAppliedOutcome.NotPresent,
          },
        ],
      ])
    );
  });

  it("refuses an empty set", async () => {
    const result = await sessionWriteService.bulkAssignSessions({
      organizationId: ORG_ID,
      sessionIds: [],
      field: AgentSessionBulkAssignField.Project,
      value: PROJECT_ID,
    });

    expect(result).toEqual({ ok: false, error: Status.BadRequest });
    expect(mocks.artifactUpdateMany).not.toHaveBeenCalled();
  });

  it("counts a duplicated id once so a repeat cannot fake a shortfall", async () => {
    const result = await sessionWriteService.bulkAssignSessions({
      organizationId: ORG_ID,
      sessionIds: [SESSION_A, SESSION_A],
      field: AgentSessionBulkAssignField.Project,
      value: PROJECT_ID,
    });

    expect(result.ok).toBe(true);
    expect(mocks.artifactUpdateMany.mock.calls[0][0].where.id).toEqual({
      in: [SESSION_A],
    });
  });

  it("refuses when the locked read covers fewer rows than the write predicate would", async () => {
    mocks.projectIdBySession.delete(SESSION_B);

    const result = await sessionWriteService.commitBulkAssignment({
      organizationId: ORG_ID,
      sessionIds: [SESSION_A, SESSION_B],
      field: AgentSessionBulkAssignField.Project,
      value: PROJECT_ID,
    });

    expect(result).toEqual({ ok: false, error: Status.NotFound });
    expect(mocks.txRolledBack).toBe(true);
    expect(mocks.artifactUpdateMany.mock.calls[0][0].where.id).toEqual({
      in: [SESSION_A],
    });
  });

  it("gives every id it wrote a prior value read under the lock", async () => {
    mocks.projectIdBySession.set(SESSION_A, OTHER_PROJECT_ID);

    const result = await sessionWriteService.commitBulkAssignment({
      organizationId: ORG_ID,
      sessionIds: [SESSION_A, SESSION_B],
      field: AgentSessionBulkAssignField.Project,
      value: PROJECT_ID,
    });

    if (!result.ok) {
      throw new Error("expected the wholly-authorized set to commit");
    }
    const writtenIds = mocks.artifactUpdateMany.mock.calls[0][0].where.id.in;
    const describedIds = result.value.changes.map(
      (change) => change.artifactId
    );
    expect(describedIds).toEqual(expect.arrayContaining(writtenIds));
    expect(result.value.changes[0].before).toBe(OTHER_PROJECT_ID);
  });

  it("commits the assignment without the post-commit row read, so that read cannot fail an applied write", async () => {
    mocks.listSessionsByArtifactIds.mockRejectedValue(
      new Error("post-commit row read failed")
    );

    const result = await sessionWriteService.commitBulkAssignment({
      organizationId: ORG_ID,
      sessionIds: [SESSION_A, SESSION_B, SESSION_A],
      field: AgentSessionBulkAssignField.Project,
      value: PROJECT_ID,
    });

    expect(result).toMatchObject({ ok: true, value: { count: 2 } });
    expect(mocks.txRolledBack).toBe(false);
    expect(mocks.listSessionsByArtifactIds).not.toHaveBeenCalled();
  });
});
