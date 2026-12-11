import { createHash } from "node:crypto";
import {
  GitHubIssueSyncState,
  GitHubProjectCommandKind,
} from "@repo/api/src/types/github-issue-sync";
import { ProjectStatus } from "@repo/api/src/types/project";
import { Status } from "@repo/api/src/types/result";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  db: {
    $queryRaw: vi.fn(),
    user: { findFirst: vi.fn() },
    gitHubIssueSyncConfig: { findFirst: vi.fn() },
    project: { findFirst: vi.fn() },
    gitHubProjectMirror: { findFirst: vi.fn(), updateMany: vi.fn() },
    gitHubInstallationRepository: { findFirst: vi.fn() },
    gitHubIssueMirror: { findFirst: vi.fn() },
  },
  enqueue: vi.fn(),
  enqueueLatest: vi.fn(),
}));
vi.mock("@repo/database", async (original) => ({
  ...(await original<object>()),
  GitHubInstallationStatus: { ACTIVE: "ACTIVE" },
  withDb: Object.assign((fn: (db: typeof h.db) => unknown) => fn(h.db), {
    tx: (fn: (db: typeof h.db) => unknown) => fn(h.db),
  }),
}));
vi.mock("./request-queue", () => ({
  githubSyncRequestQueue: {
    enqueue: h.enqueue,
    enqueueLatest: h.enqueueLatest,
  },
}));

import { githubProjectMutationService } from "./project-mutation-service";

const org = "01900000-0000-7000-8000-000000000001";
const actor = "01900000-0000-7000-8000-000000000002";
const projectId = "01900000-0000-7000-8000-000000000003";
const repositoryId = "01900000-0000-7000-8000-000000000004";
const artifactId = "01900000-0000-7000-8000-000000000005";
const project = {
  id: projectId,
  organizationId: org,
  name: "Delivery",
  description: null,
  status: ProjectStatus.NotStarted,
};
const mirror = {
  id: "mirror",
  organizationId: org,
  projectId,
  ownerId: "O1",
  project,
  confirmed: {
    name: "Delivery",
    description: "",
    status: ProjectStatus.NotStarted,
  },
  observedAt: new Date("2026-12-04T00:00:00Z"),
};
const create = {
  kind: GitHubProjectCommandKind.Create,
  projectId,
  repositoryId,
  ownerId: "O1",
};

beforeEach(() => {
  h.db.$queryRaw.mockResolvedValue([
    { mapped: false, mappedValue: null, sourceValue: null, statusBase: null },
  ]);
  h.db.user.findFirst.mockResolvedValue({ id: actor });
  h.db.gitHubIssueSyncConfig.findFirst.mockResolvedValue({ enabled: true });
  h.db.project.findFirst.mockResolvedValue(project);
  h.db.gitHubProjectMirror.findFirst.mockResolvedValue(mirror);
  h.db.gitHubInstallationRepository.findFirst.mockResolvedValue({
    id: repositoryId,
  });
  h.db.gitHubIssueMirror.findFirst.mockResolvedValue({ id: "issue-mirror" });
  h.enqueue.mockResolvedValue({ id: "request" });
  h.enqueueLatest.mockResolvedValue({ id: "request" });
});

describe("native Project sync intent recording", () => {
  it("does not automatically export an unrelated local Project", async () => {
    h.db.gitHubProjectMirror.findFirst.mockResolvedValue(null);
    await githubProjectMutationService.enqueue(org, projectId, actor);
    expect(h.enqueue).not.toHaveBeenCalled();
  });
  it("records metadata through the existing durable queue with the initiating actor", async () => {
    await githubProjectMutationService.enqueue(org, projectId, actor);
    expect(h.enqueueLatest).toHaveBeenCalledWith(
      org,
      expect.objectContaining({
        actorId: actor,
        subjectKey: `project:${projectId}`,
        payload: {
          projectId,
          desired: {
            name: "Delivery",
            description: "",
            status: ProjectStatus.NotStarted,
          },
          base: mirror.confirmed,
        },
      })
    );
    expect(h.db.gitHubProjectMirror.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "mirror", organizationId: org } })
    );
  });
  it("accepts only an explicit connected-repository creation command", async () => {
    h.db.gitHubProjectMirror.findFirst.mockResolvedValue(null);
    expect(
      await githubProjectMutationService.enqueueCommand(org, actor, create)
    ).toEqual({ ok: true, value: { accepted: true, requestId: "request" } });
    const payload = h.enqueue.mock.calls[0][1];
    expect(payload.operationKey).toBe(`project-create:${projectId}`);
    expect(payload.payload.identityMarker).toBe(
      `closedloop-${createHash("sha256").update(`${org}:project-create:${projectId}`).digest("hex")}`
    );
    expect(payload.payload.command).toEqual(create);
  });
  it("deduplicates repeated creation intent by native Project identity", async () => {
    h.db.gitHubProjectMirror.findFirst.mockResolvedValue(null);
    await githubProjectMutationService.enqueueCommand(org, actor, create);
    await githubProjectMutationService.enqueueCommand(org, actor, create);
    expect(h.enqueue.mock.calls[0][1].operationKey).toBe(
      h.enqueue.mock.calls[1][1].operationKey
    );
  });
  it.each(["actor", "disabled", "repository"])(
    "rejects a creation when %s is unavailable",
    async (unavailable) => {
      if (unavailable === "actor") {
        h.db.user.findFirst.mockResolvedValue(null);
      }
      if (unavailable === "disabled") {
        h.db.gitHubIssueSyncConfig.findFirst.mockResolvedValue(null);
      }
      if (unavailable === "repository") {
        h.db.gitHubInstallationRepository.findFirst.mockResolvedValue(null);
      }
      expect(
        await githubProjectMutationService.enqueueCommand(org, actor, create)
      ).toEqual({ ok: false, error: Status.Forbidden });
      expect(h.enqueue).not.toHaveBeenCalled();
    }
  );
  it("does not remap a native Project to a different source owner", async () => {
    expect(
      await githubProjectMutationService.enqueueCommand(org, actor, {
        ...create,
        ownerId: "OTHER",
      })
    ).toEqual({ ok: false, error: Status.Conflict });
    expect(h.enqueue).not.toHaveBeenCalled();
  });
  it("rejects unavailable native Projects", async () => {
    h.db.project.findFirst.mockResolvedValue(null);
    expect(
      await githubProjectMutationService.enqueueCommand(org, actor, create)
    ).toEqual({ ok: false, error: Status.NotFound });
    expect(h.enqueue).not.toHaveBeenCalled();
  });
  it("requires an existing mirror for non-creation commands", async () => {
    h.db.gitHubProjectMirror.findFirst.mockResolvedValue(null);
    expect(
      await githubProjectMutationService.enqueueCommand(org, actor, {
        kind: GitHubProjectCommandKind.DeleteField,
        projectId,
        fieldId: "FIELD",
      })
    ).toEqual({ ok: false, error: Status.NotFound });
  });
  it("rejects membership for an issue outside the caller's organization", async () => {
    h.db.gitHubIssueMirror.findFirst.mockImplementation(({ where }) =>
      !where.organizationId || where.organizationId === "other-org"
        ? { id: "other" }
        : null
    );
    expect(
      await githubProjectMutationService.enqueueCommand(org, actor, {
        kind: GitHubProjectCommandKind.Membership,
        projectId,
        artifactId,
        present: true,
      })
    ).toEqual({ ok: false, error: Status.Forbidden });
    expect(h.enqueue).not.toHaveBeenCalled();
  });
  it("coalesces rapid membership changes into one stable latest-intent target", async () => {
    await githubProjectMutationService.enqueueCommand(org, actor, {
      kind: GitHubProjectCommandKind.Membership,
      projectId,
      artifactId,
      present: true,
    });
    await githubProjectMutationService.enqueueCommand(org, actor, {
      kind: GitHubProjectCommandKind.Membership,
      projectId,
      artifactId,
      present: false,
    });
    expect(h.enqueue).not.toHaveBeenCalled();
    expect(h.enqueueLatest.mock.calls[0][1].operationKey).toBe(
      h.enqueueLatest.mock.calls[1][1].operationKey
    );
    expect(h.enqueueLatest.mock.calls[1][1].payload.command.present).toBe(
      false
    );
  });
  it("coalesces set and clear for the same item field into one latest-intent target", async () => {
    await githubProjectMutationService.enqueueCommand(org, actor, {
      kind: GitHubProjectCommandKind.SetFieldValue,
      projectId,
      itemId: "ITEM",
      fieldId: "FIELD",
      value: { number: 0 },
    });
    await githubProjectMutationService.enqueueCommand(org, actor, {
      kind: GitHubProjectCommandKind.ClearFieldValue,
      projectId,
      itemId: "ITEM",
      fieldId: "FIELD",
    });
    expect(h.enqueueLatest.mock.calls[0][1].operationKey).toBe(
      h.enqueueLatest.mock.calls[1][1].operationKey
    );
    expect(h.enqueueLatest.mock.calls[1][1].payload.command.kind).toBe(
      GitHubProjectCommandKind.ClearFieldValue
    );
  });
  it("coalesces definition updates and deletion by stable field identity", async () => {
    await githubProjectMutationService.enqueueCommand(org, actor, {
      kind: GitHubProjectCommandKind.UpdateField,
      projectId,
      fieldId: "FIELD",
      name: "Estimate",
    });
    await githubProjectMutationService.enqueueCommand(org, actor, {
      kind: GitHubProjectCommandKind.DeleteField,
      projectId,
      fieldId: "FIELD",
    });
    expect(h.enqueueLatest.mock.calls[0][1].operationKey).toBe(
      h.enqueueLatest.mock.calls[1][1].operationKey
    );
    expect(h.enqueueLatest.mock.calls[1][1].payload.command.kind).toBe(
      GitHubProjectCommandKind.DeleteField
    );
  });
  it("rejects malformed wire commands before database writes", async () => {
    const malformed = JSON.parse(
      '{"kind":"set_field_value","projectId":"not-a-uuid","value":{"number":null}}'
    );
    expect(
      await githubProjectMutationService.enqueueCommand(org, actor, malformed)
    ).toEqual({ ok: false, error: Status.BadRequest });
    expect(h.db.user.findFirst).not.toHaveBeenCalled();
    expect(h.enqueue).not.toHaveBeenCalled();
  });
});

describe("independent Project command visibility", () => {
  it("retains the conflict entry point while accepting an unrelated membership command", async () => {
    const conflict = { name: { local: "Delivery", remote: "Other title" } };
    let state: GitHubIssueSyncState = GitHubIssueSyncState.Conflict;
    h.db.gitHubProjectMirror.findFirst.mockResolvedValue({
      ...mirror,
      state,
      conflict,
    });
    h.db.gitHubProjectMirror.updateMany.mockImplementation(
      ({ where, data }) => {
        if (where.state?.not === state) {
          return { count: 0 };
        }
        state = data.state;
        return { count: 1 };
      }
    );
    const result = await githubProjectMutationService.enqueueCommand(
      org,
      actor,
      {
        kind: GitHubProjectCommandKind.Membership,
        projectId,
        artifactId,
        present: true,
      }
    );
    expect(result.ok).toBe(true);
    expect(h.enqueueLatest).toHaveBeenCalled();
    expect(state).toBe(GitHubIssueSyncState.Conflict);
    expect(conflict.name.remote).toBe("Other title");
  });
});
