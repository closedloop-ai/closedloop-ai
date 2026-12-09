import {
  GitHubProjectCommandKind,
  GitHubProjectCustomFieldType,
} from "@repo/api/src/types/github-issue-sync";
import { ProjectStatus } from "@repo/api/src/types/project";
import { GitHubInstallationStatus } from "@repo/database";
import { GitHubProviderResultStatus } from "@repo/github/provider-result";
import { describe, expect, it } from "vitest";
import {
  actor,
  artifactId,
  checkpointPayload,
  claim,
  done,
  executePublication,
  h,
  inventoryProgress,
  marker,
  mirror,
  nativeFields,
  org,
  project,
  projectId,
  repositoryId,
  success,
} from "@/__tests__/support/integrations/github/issue-sync/project-publication.test-fixtures";
import { GitHubSyncRequestReason } from "./sync-request-reasons";
import { GitHubSyncWorkKind } from "./work-kind";

describe("original-user Project publication", () => {
  it("reacquires the original actor credential and merges metadata before publication", async () => {
    const request = claim();
    await executePublication(request);
    expect(h.credential).toHaveBeenCalledWith({
      organizationId: org,
      userId: actor,
      now: expect.any(Date),
    });
    expect(h.octokit).toHaveBeenCalledWith("original-user-token");
    expect(h.updateProject).toHaveBeenCalledWith(
      { originalUser: true },
      {
        projectId: "P1",
        title: "Native title",
        shortDescription: "Description",
        closed: false,
      }
    );
    expect(h.queue.settle).not.toHaveBeenCalled();
    h.readProject.mockResolvedValue(success(project("Native title")));
    request.payload = checkpointPayload();
    await executePublication(request);
    expect(h.queue.settle).toHaveBeenCalled();
    expect(h.queue.enqueueLatest).toHaveBeenCalledWith(org, {
      subjectKey: "project:P1",
      operationKey: "project-read:P1",
      kind: GitHubSyncWorkKind.Project,
      payload: { repositoryId, projectId: "P1" },
    });
    expect(
      h.db.gitHubInstallationRepository.findFirst
    ).toHaveBeenLastCalledWith({
      where: {
        issueProjectMirrors: { some: { id: mirror().id, organizationId: org } },
        removedAt: null,
        installation: {
          organizationId: org,
          status: GitHubInstallationStatus.ACTIVE,
        },
      },
      select: { id: true },
    });
  });
  it("settles superseded native metadata without replaying an older edit", async () => {
    h.db.project.findFirst.mockResolvedValue({
      id: projectId,
      organizationId: org,
      ...nativeFields,
      name: "Newer native edit",
    });
    await executePublication(claim());
    expect(h.updateProject).not.toHaveBeenCalled();
    expect(h.credential).not.toHaveBeenCalled();
    expect(h.queue.settle).toHaveBeenCalled();
  });
  it("recovers an applied metadata update without writing it twice", async () => {
    h.readProject.mockResolvedValue(success(project("Native title")));
    await executePublication(claim());
    expect(h.updateProject).not.toHaveBeenCalled();
    expect(h.queue.settle).toHaveBeenCalled();
  });
  it("settles a NotStarted to InProgress edit GitHub cannot represent instead of resending it forever", async () => {
    h.db.project.findFirst.mockResolvedValue({
      id: projectId,
      organizationId: org,
      ...nativeFields,
      status: ProjectStatus.InProgress,
    });
    h.readProject.mockResolvedValue(success(project("Native title")));
    const request = claim();
    request.payload = {
      ...request.payload,
      base: { ...nativeFields },
      desired: { ...nativeFields, status: ProjectStatus.InProgress },
    };
    await executePublication(request);
    expect(h.updateProject).not.toHaveBeenCalled();
    expect(h.queue.settle).toHaveBeenCalled();
  });
  it("retains divergent metadata as a conflict instead of overwriting GitHub", async () => {
    h.readProject.mockResolvedValue(success(project("GitHub title")));
    await executePublication(claim());
    expect(h.updateProject).not.toHaveBeenCalled();
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      expect.anything(),
      GitHubSyncRequestReason.FieldConflict,
      300
    );
    expect(h.queue.settle).not.toHaveBeenCalled();
  });
  it.each(["actor", "configuration", "project"])(
    "revalidates %s availability after queueing",
    async (unavailable) => {
      if (unavailable === "actor") {
        h.db.user.findFirst.mockResolvedValue(null);
      }
      if (unavailable === "configuration") {
        h.db.gitHubIssueSyncConfig.findFirst.mockResolvedValue(null);
      }
      if (unavailable === "project") {
        h.db.project.findFirst.mockResolvedValue(null);
      }
      await executePublication(claim());
      expect(h.credential).not.toHaveBeenCalled();
      expect(h.updateProject).not.toHaveBeenCalled();
      expect(h.queue.settle).not.toHaveBeenCalled();
    }
  );
  it("retains requests whose original grant is no longer available", async () => {
    h.credential.mockResolvedValue({ ok: false, denial: "not_connected" });
    await executePublication(claim());
    expect(h.updateProject).not.toHaveBeenCalled();
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      expect.anything(),
      GitHubSyncRequestReason.PublicationNotConnected,
      300
    );
  });
  it("cannot start provider work after losing its claim generation", async () => {
    h.db.gitHubSyncRequest.findFirst.mockResolvedValue(null);
    await executePublication(claim());
    expect(h.credential).not.toHaveBeenCalled();
  });
  it("does not mutate GitHub when the latest claim or enabled configuration changed just before writing", async () => {
    h.queue.refreshBeforeWrite.mockResolvedValue(false);
    await executePublication(claim());
    expect(h.updateProject).not.toHaveBeenCalled();
    expect(h.queue.settle).not.toHaveBeenCalled();
  });
  it("cannot settle a successor after a provider response arrives late", async () => {
    h.db.gitHubSyncRequest.updateMany.mockResolvedValue({ count: 0 });
    await executePublication(claim());
    expect(h.db.gitHubProjectMirror.updateMany).not.toHaveBeenCalled();
    expect(h.queue.settle).not.toHaveBeenCalled();
  });
  it("retains durable provider retry windows", async () => {
    h.readProject.mockResolvedValue({
      status: GitHubProviderResultStatus.ProviderRateLimit,
      retryAfterSeconds: 120,
    });
    await executePublication(claim());
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      expect.anything(),
      GitHubProviderResultStatus.ProviderRateLimit,
      120
    );
  });
});

describe("Project item membership and values", () => {
  it("does not add duplicate membership already visible in GitHub", async () => {
    await executePublication(
      claim(
        {
          kind: GitHubProjectCommandKind.Membership,
          artifactId,
          present: true,
        },
        inventoryProgress()
      )
    );
    expect(h.addItem).not.toHaveBeenCalled();
    expect(h.queue.settle).toHaveBeenCalled();
    expect(h.queue.enqueue).toHaveBeenCalledWith(
      org,
      expect.objectContaining({ payload: { artifactId, projectMirrorIds: [] } })
    );
  });
  it("adds only the mapped same-org issue and durably invalidates observations first", async () => {
    h.memberships.mockResolvedValue(success({ nodes: [], pageInfo: done }));
    const inventory = project();
    inventory.items.nodes = [];
    await executePublication(
      claim(
        {
          kind: GitHubProjectCommandKind.Membership,
          artifactId,
          present: true,
        },
        { inventory }
      )
    );
    expect(h.addItem).toHaveBeenCalledWith(
      { originalUser: true },
      { projectId: "P1", contentId: "I1" }
    );
    expect(checkpointPayload().progress.inventory).toBeUndefined();
  });
  it("does not publish an unavailable issue or remove unrelated items", async () => {
    h.db.gitHubIssueMirror.findFirst.mockResolvedValue(null);
    await executePublication(
      claim(
        {
          kind: GitHubProjectCommandKind.Membership,
          artifactId,
          present: false,
        },
        inventoryProgress()
      )
    );
    expect(h.removeItem).not.toHaveBeenCalled();
    expect(h.queue.settle).not.toHaveBeenCalled();
  });
  it("removes mapped membership and treats an already absent item as converged", async () => {
    await executePublication(
      claim(
        {
          kind: GitHubProjectCommandKind.Membership,
          artifactId,
          present: false,
        },
        inventoryProgress()
      )
    );
    expect(h.removeItem).toHaveBeenCalledWith(
      { originalUser: true },
      { projectId: "P1", itemId: "ITEM1" }
    );
    h.removeItem.mockClear();
    h.memberships.mockResolvedValue(success({ nodes: [], pageInfo: done }));
    const inventory = project();
    inventory.items.nodes = [];
    await executePublication(
      claim(
        {
          kind: GitHubProjectCommandKind.Membership,
          artifactId,
          present: false,
        },
        { inventory }
      )
    );
    expect(h.removeItem).not.toHaveBeenCalled();
  });
  it("re-observes ambiguous membership writes instead of assuming stale inventory", async () => {
    h.memberships.mockResolvedValue(success({ nodes: [], pageInfo: done }));
    const inventory = project();
    inventory.items.nodes = [];
    h.addItem.mockResolvedValue({
      status: GitHubProviderResultStatus.ProviderUnavailable,
    });
    await executePublication(
      claim(
        {
          kind: GitHubProjectCommandKind.Membership,
          artifactId,
          present: true,
        },
        { inventory }
      )
    );
    const request = claim();
    request.payload = checkpointPayload();
    await executePublication(request);
    expect(h.readTargets).toHaveBeenCalledTimes(2);
    expect(h.readProject).not.toHaveBeenCalled();
    expect(h.addItem).toHaveBeenCalledTimes(2);
  });
  it.each([
    { number: 0 },
    { text: "" },
    { date: "2026-12-04" },
    { singleSelectOptionId: "OPTION" },
    { iterationId: "ITERATION" },
    { multiSelectOptionIds: ["OPTION"] },
  ])(
    "publishes typed field values without truthiness loss: %j",
    async (value) => {
      await executePublication(
        claim(
          {
            kind: GitHubProjectCommandKind.SetFieldValue,
            itemId: "ITEM1",
            fieldId: "F1",
            value,
          },
          { ...inventoryProgress(), valuesComplete: true, values: [] }
        )
      );
      expect(h.setValue).toHaveBeenCalledWith(
        { originalUser: true },
        { projectId: "P1", itemId: "ITEM1", fieldId: "F1", value }
      );
    }
  );
  it("skips an already applied zero value on retry", async () => {
    await executePublication(
      claim(
        {
          kind: GitHubProjectCommandKind.SetFieldValue,
          itemId: "ITEM1",
          fieldId: "F1",
          value: { number: 0 },
        },
        {
          ...inventoryProgress(),
          valuesComplete: true,
          values: [
            {
              __typename: "ProjectV2ItemFieldNumberValue",
              number: 0,
              field: { id: "F1" },
            },
          ],
        }
      )
    );
    expect(h.setValue).not.toHaveBeenCalled();
    expect(h.queue.settle).toHaveBeenCalled();
  });
  it("pages every item field value before deciding whether a clear is needed", async () => {
    h.readValues.mockResolvedValue(
      success({
        nodes: [
          {
            __typename: "ProjectV2ItemFieldTextValue",
            id: "V1",
            text: "text",
            field: { id: "F1" },
          },
        ],
        pageInfo: { hasNextPage: true, endCursor: "values-next" },
      })
    );
    await executePublication(
      claim(
        {
          kind: GitHubProjectCommandKind.ClearFieldValue,
          itemId: "ITEM1",
          fieldId: "F1",
        },
        inventoryProgress()
      )
    );
    expect(h.clearValue).not.toHaveBeenCalled();
    expect(checkpointPayload().progress).toMatchObject({
      valuesAfter: "values-next",
      valuesComplete: false,
    });
  });
  it("clears present values and skips already empty values", async () => {
    const command = {
      kind: GitHubProjectCommandKind.ClearFieldValue,
      itemId: "ITEM1",
      fieldId: "F1",
    };
    await executePublication(
      claim(command, {
        ...inventoryProgress(),
        valuesComplete: true,
        values: [
          {
            __typename: "ProjectV2ItemFieldTextValue",
            text: "",
            field: { id: "F1" },
          },
        ],
      })
    );
    expect(h.clearValue).toHaveBeenCalledOnce();
    h.clearValue.mockClear();
    await executePublication(
      claim(command, {
        ...inventoryProgress(),
        valuesComplete: true,
        values: [],
      })
    );
    expect(h.clearValue).not.toHaveBeenCalled();
  });
  it("rejects field IDs or item IDs outside the mapped Project", async () => {
    await executePublication(
      claim(
        {
          kind: GitHubProjectCommandKind.SetFieldValue,
          itemId: "OTHER-ITEM",
          fieldId: "F1",
          value: { number: 2 },
        },
        inventoryProgress()
      )
    );
    expect(h.setValue).not.toHaveBeenCalled();
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      expect.anything(),
      GitHubSyncRequestReason.ProjectFieldOwnershipRequired,
      300
    );
  });
});

describe("Project field definitions", () => {
  it("updates a field in the mapped Project through the existing provider helper", async () => {
    await executePublication(
      claim(
        {
          kind: GitHubProjectCommandKind.UpdateField,
          fieldId: "F1",
          name: "New estimate",
        },
        inventoryProgress()
      )
    );
    expect(h.updateField).toHaveBeenCalledWith(
      { originalUser: true },
      { fieldId: "F1", name: "New estimate" }
    );
  });
  it("deletes mapped fields and converges when a previous delete already applied", async () => {
    const command = {
      kind: GitHubProjectCommandKind.DeleteField,
      fieldId: "F1",
    };
    await executePublication(claim(command, inventoryProgress()));
    expect(h.deleteField).toHaveBeenCalledOnce();
    h.deleteField.mockClear();
    const inventory = project();
    inventory.fields.nodes = [];
    h.readTargets.mockResolvedValue(
      success({ project: project(), field: null })
    );
    await executePublication(claim(command, { inventory }));
    expect(h.deleteField).not.toHaveBeenCalled();
  });
  it("records an attempted field creation before calling GitHub", async () => {
    await executePublication(
      claim(
        {
          kind: GitHubProjectCommandKind.CreateField,
          name: "Estimate",
          dataType: GitHubProjectCustomFieldType.Number,
        },
        inventoryProgress()
      )
    );
    expect(h.createField).toHaveBeenCalledWith(
      { originalUser: true },
      expect.objectContaining({
        projectId: "P1",
        dataType: GitHubProjectCustomFieldType.Number,
        name: marker(claim()),
      })
    );
    expect(checkpointPayload().progress).toMatchObject({
      createAttempted: true,
      createdFieldId: "F2",
    });
  });
  it("recovers a field created before its receipt without creating another", async () => {
    const inventory = project();
    inventory.fields.nodes.push({
      __typename: "ProjectV2Field",
      id: "F2",
      name: marker(claim()),
      dataType: GitHubProjectCustomFieldType.Number,
    });
    await executePublication(
      claim(
        {
          kind: GitHubProjectCommandKind.CreateField,
          name: "Estimate",
          dataType: GitHubProjectCustomFieldType.Number,
        },
        { inventory, createAttempted: true }
      )
    );
    expect(h.createField).not.toHaveBeenCalled();
    expect(h.updateField).toHaveBeenCalledWith(
      { originalUser: true },
      { fieldId: "F2", name: "Estimate" }
    );
    expect(checkpointPayload().progress.createdFieldId).toBe("F2");
    expect(h.queue.settle).not.toHaveBeenCalled();
  });
  it("drops the cached field definitions when re-observing an ambiguous field creation", async () => {
    await executePublication(
      claim(
        {
          kind: GitHubProjectCommandKind.CreateField,
          name: "Estimate",
          dataType: GitHubProjectCustomFieldType.Number,
        },
        { fieldInventory: project(), createAttempted: true }
      )
    );
    expect(h.createField).not.toHaveBeenCalled();
    const progress = checkpointPayload()?.progress;
    expect(progress).toMatchObject({ createAttempted: true });
    expect(progress).not.toHaveProperty("fieldInventory");
    expect(progress).not.toHaveProperty("inventory");
  });
  it("waits for an ambiguous field creation to become observable instead of duplicating it", async () => {
    await executePublication(
      claim(
        {
          kind: GitHubProjectCommandKind.CreateField,
          name: "Estimate",
          dataType: GitHubProjectCustomFieldType.Number,
        },
        { ...inventoryProgress(), createAttempted: true }
      )
    );
    expect(h.createField).not.toHaveBeenCalled();
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      expect.anything(),
      GitHubSyncRequestReason.ProjectCreationOutcomeUnconfirmed,
      30
    );
  });
});

describe("explicit native Project creation", () => {
  const create = {
    kind: GitHubProjectCommandKind.Create,
    repositoryId,
    ownerId: "O1",
  };
  beforeEach(() => {
    h.db.gitHubProjectMirror.findFirst.mockResolvedValue(null);
  });
  it("creates only after explicit mapping, records identity, then restores the exact native title", async () => {
    await executePublication(claim(create));
    expect(h.readOwner).toHaveBeenCalledWith(
      { originalUser: true },
      "closedloop-ai",
      "closedloop-ai"
    );
    expect(h.createProject).toHaveBeenCalledWith(
      { originalUser: true },
      {
        ownerId: "O1",
        repositoryId: "REPO1",
        title: marker(claim()),
        clientMutationId: "operation",
      }
    );
    expect(h.db.gitHubProjectMirror.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          projectId,
          state: "pending",
          nodeId: "P1",
        }),
      })
    );
    expect(h.updateProject).toHaveBeenCalledWith(
      { originalUser: true },
      expect.objectContaining({
        title: "Native title",
        readme: expect.stringContaining(
          `/closedloop/teams/01900000-0000-7000-8000-000000000099/projects/${projectId}`
        ),
      })
    );
    expect(h.queue.settle).toHaveBeenCalled();
  });
  it("restores the native title of a teamless Project without a readme link", async () => {
    h.db.project.findFirst.mockResolvedValue({
      id: projectId,
      organizationId: org,
      slug: "PRO-1",
      organization: { slug: "closedloop" },
      teams: [],
      ...nativeFields,
    });
    await executePublication(claim(create));
    expect(h.updateProject).toHaveBeenCalledWith(
      { originalUser: true },
      expect.not.objectContaining({ readme: expect.anything() })
    );
    expect(h.updateProject).toHaveBeenCalledWith(
      { originalUser: true },
      expect.objectContaining({ title: "Native title" })
    );
    expect(h.queue.settle).toHaveBeenCalled();
  });
  it("does not record a create attempt after the claim loses permission to write", async () => {
    h.queue.refreshBeforeWrite.mockResolvedValue(false);
    await executePublication(claim(create));
    expect(h.createProject).not.toHaveBeenCalled();
    expect(h.db.gitHubSyncRequest.updateMany).not.toHaveBeenCalled();
  });
  it("rejects a selected owner that does not own the connected repository", async () => {
    h.readOwner.mockResolvedValue(
      success({ id: "REPO1", owner: { id: "OTHER" } })
    );
    await executePublication(claim(create));
    expect(h.createProject).not.toHaveBeenCalled();
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      expect.anything(),
      GitHubSyncRequestReason.ProjectOwnerMismatch,
      300
    );
  });
  it("pages discovery before deciding no operation marker exists", async () => {
    h.listProjects.mockResolvedValue(
      success({ nodes: [], pageInfo: { hasNextPage: true, endCursor: "next" } })
    );
    await executePublication(claim(create));
    expect(h.createProject).not.toHaveBeenCalled();
    expect(checkpointPayload().progress.createAfter).toBe("next");
  });
  it("recovers a create after GitHub succeeded but before the native receipt", async () => {
    h.listProjects.mockResolvedValue(
      success({ nodes: [project(marker(claim()))], pageInfo: done })
    );
    await executePublication(claim(create, { createAttempted: true }));
    expect(h.createProject).not.toHaveBeenCalled();
    expect(h.db.gitHubProjectMirror.upsert).toHaveBeenCalled();
    expect(h.updateProject).toHaveBeenCalledWith(
      { originalUser: true },
      expect.objectContaining({ title: "Native title" })
    );
  });
  it("does not identify a Project by its human title alone", async () => {
    h.listProjects.mockResolvedValue(
      success({ nodes: [project("Native title")], pageInfo: done })
    );
    await executePublication(claim(create, { createAttempted: true }));
    expect(h.db.gitHubProjectMirror.upsert).not.toHaveBeenCalled();
    expect(h.createProject).not.toHaveBeenCalled();
    expect(h.queue.settle).not.toHaveBeenCalled();
  });
  it("retries a title restore after a crash following the durable mirror receipt", async () => {
    h.db.gitHubProjectMirror.findFirst.mockResolvedValue(mirror());
    h.readProject.mockResolvedValue(success(project(marker(claim()))));
    await executePublication(claim(create, { createAttempted: true }));
    expect(h.createProject).not.toHaveBeenCalled();
    expect(h.updateProject).toHaveBeenCalledWith(
      { originalUser: true },
      expect.objectContaining({ title: "Native title" })
    );
  });
  it("converges after an ambiguous rename already restored the human title", async () => {
    h.db.gitHubProjectMirror.findFirst.mockResolvedValue(mirror());
    h.readProject.mockResolvedValue(success(project("Native title")));
    await executePublication(claim(create, { createAttempted: true }));
    expect(h.createProject).not.toHaveBeenCalled();
    expect(h.updateProject).not.toHaveBeenCalled();
    expect(h.queue.settle).toHaveBeenCalled();
  });
  it("keeps the Project pending when the title restore fails", async () => {
    h.db.gitHubProjectMirror.findFirst.mockResolvedValue(mirror());
    h.updateProject.mockResolvedValue({
      status: GitHubProviderResultStatus.ProviderUnavailable,
    });
    await executePublication(claim(create, { createAttempted: true }));
    expect(h.queue.settle).not.toHaveBeenCalled();
  });
  it("retries a definitively rejected create after permissions recover", async () => {
    h.createProject.mockResolvedValueOnce({
      status: GitHubProviderResultStatus.ProviderPermissionFiltered,
    });
    await executePublication(claim(create));
    const request = claim(create);
    request.payload = checkpointPayload();
    expect(checkpointPayload().progress.createAttempted).toBe(false);
    await executePublication(request);
    expect(h.createProject).toHaveBeenCalledTimes(2);
    expect(h.queue.settle).toHaveBeenCalled();
  });
  it("reconciles an ambiguous POST without sending another create", async () => {
    h.createProject.mockResolvedValueOnce({
      status: GitHubProviderResultStatus.ProviderUnavailable,
    });
    await executePublication(claim(create));
    const request = claim(create);
    request.payload = checkpointPayload();
    expect(checkpointPayload().progress.createAttempted).toBe(true);
    h.listProjects.mockResolvedValue(
      success({ nodes: [project(marker(request))], pageInfo: done })
    );
    await executePublication(request);
    expect(h.createProject).toHaveBeenCalledOnce();
    expect(h.queue.settle).toHaveBeenCalled();
  });
  it("will not issue a second create while the first outcome is unknown", async () => {
    await executePublication(claim(create, { createAttempted: true }));
    expect(h.createProject).not.toHaveBeenCalled();
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      expect.anything(),
      GitHubSyncRequestReason.ProjectCreationOutcomeUnconfirmed,
      30
    );
  });
});

describe("Project publication observed completion", () => {
  it("keeps metadata publication pending after an acknowledgement until a fresh read matches", async () => {
    const request = claim();
    await executePublication(request);
    expect(h.updateProject).toHaveBeenCalledTimes(1);
    expect(h.queue.settle).not.toHaveBeenCalled();
    const resumed = claim();
    resumed.payload = checkpointPayload();
    await executePublication(resumed);
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      resumed,
      GitHubSyncRequestReason.ProviderWriteNotObserved,
      5
    );
    expect(h.updateProject).toHaveBeenCalledTimes(1);
    expect(h.queue.settle).not.toHaveBeenCalled();
  });
  it("does not settle an ignored typed value update or change its original actor", async () => {
    const request = claim(
      {
        kind: GitHubProjectCommandKind.SetFieldValue,
        itemId: "ITEM1",
        fieldId: "F1",
        value: { number: 0 },
      },
      {
        ...inventoryProgress(),
        valuesComplete: true,
        values: [],
        awaitingObservation: true,
      }
    );
    await executePublication(request);
    expect(h.setValue).not.toHaveBeenCalled();
    expect(h.queue.settle).not.toHaveBeenCalled();
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      request,
      GitHubSyncRequestReason.ProviderWriteNotObserved,
      5
    );
    expect(h.credential).toHaveBeenCalledWith(
      expect.objectContaining({ userId: actor })
    );
  });
  it("does not settle a field rename until the actual provider definition matches", async () => {
    const request = claim(
      {
        kind: GitHubProjectCommandKind.UpdateField,
        fieldId: "F1",
        name: "Renamed",
      },
      { ...inventoryProgress(), awaitingObservation: true }
    );
    await executePublication(request);
    expect(h.updateField).not.toHaveBeenCalled();
    expect(h.queue.settle).not.toHaveBeenCalled();
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      request,
      GitHubSyncRequestReason.ProviderWriteNotObserved,
      5
    );
  });
  it("keeps a removed membership pending when the provider still returns that item", async () => {
    const request = claim(
      { kind: GitHubProjectCommandKind.Membership, artifactId, present: false },
      { ...inventoryProgress(), awaitingObservation: true }
    );
    await executePublication(request);
    expect(h.removeItem).not.toHaveBeenCalled();
    expect(h.queue.settle).not.toHaveBeenCalled();
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      request,
      GitHubSyncRequestReason.ProviderWriteNotObserved,
      5
    );
  });
});

describe("targeted Project publication ownership", () => {
  it("writes a value without enumerating the Project's other100000 items", async () => {
    await executePublication(
      claim(
        {
          kind: GitHubProjectCommandKind.SetFieldValue,
          itemId: "ITEM1",
          fieldId: "F1",
          value: { number: 0 },
        },
        { valuesComplete: true, values: [] }
      )
    );
    expect(h.readProject).not.toHaveBeenCalled();
    expect(h.readTargets).toHaveBeenCalledWith(
      { originalUser: true },
      { projectId: "P1", itemId: "ITEM1", fieldId: "F1" }
    );
    expect(h.setValue).toHaveBeenCalledTimes(1);
  });
  it("rejects a field actually owned by another Project", async () => {
    h.readTargets.mockResolvedValue(
      success({
        project: project(),
        field: {
          __typename: "ProjectV2Field",
          id: "F1",
          project: { id: "FOREIGN" },
        },
      })
    );
    await executePublication(
      claim({
        kind: GitHubProjectCommandKind.UpdateField,
        fieldId: "F1",
        name: "Changed",
      })
    );
    expect(h.updateField).not.toHaveBeenCalled();
    expect(h.queue.settle).not.toHaveBeenCalled();
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      expect.anything(),
      GitHubSyncRequestReason.ProjectFieldOwnershipRequired,
      300
    );
  });
  it("pages the issue's own Project memberships before deciding it is absent", async () => {
    h.memberships.mockResolvedValue(
      success({
        nodes: [{ id: "OTHER", project: { id: "OTHER-P" } }],
        pageInfo: { hasNextPage: true, endCursor: "next-membership" },
      })
    );
    await executePublication(
      claim({
        kind: GitHubProjectCommandKind.Membership,
        artifactId,
        present: true,
      })
    );
    expect(h.addItem).not.toHaveBeenCalled();
    expect(checkpointPayload().progress.membershipAfter).toBe(
      "next-membership"
    );
    expect(h.readProject).not.toHaveBeenCalled();
  });
  it("does not mutate a transferred issue before source scope is reconciled", async () => {
    h.verifyTarget.mockResolvedValue(false);
    await executePublication(
      claim({
        kind: GitHubProjectCommandKind.Membership,
        artifactId,
        present: true,
      })
    );
    expect(h.memberships).not.toHaveBeenCalled();
    expect(h.addItem).not.toHaveBeenCalled();
    expect(h.removeItem).not.toHaveBeenCalled();
  });
});
