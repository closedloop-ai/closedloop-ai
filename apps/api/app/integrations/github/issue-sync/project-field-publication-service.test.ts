import { CustomFieldType } from "@repo/api/src/types/custom-field";
import {
  GitHubProjectCommandKind,
  GitHubProjectCustomFieldType,
} from "@repo/api/src/types/github-issue-sync";
import type { GitHubIssueProjectDetail } from "@repo/github/issue-projects";
import { describe, expect, it } from "vitest";
import {
  checkpointPayload,
  claim,
  executePublication,
  h,
  marker,
  mirror,
  project,
  success,
} from "@/__tests__/support/integrations/github/issue-sync/project-publication.test-fixtures";

describe("native field creation receipt and rename crash recovery", () => {
  const nativeFieldId = "01900000-0000-7000-8000-000000000007";
  const command = {
    kind: GitHubProjectCommandKind.CreateField,
    nativeFieldId,
    name: "Estimate",
    dataType: GitHubProjectCustomFieldType.Number,
  };
  function observed(name: string) {
    const snapshot = project();
    snapshot.fields.nodes = [
      {
        __typename: "ProjectV2Field",
        id: "F2",
        name,
        dataType: GitHubProjectCustomFieldType.Number,
      },
    ];
    return snapshot;
  }
  beforeEach(() => {
    h.nativeField.mockResolvedValue({
      id: nativeFieldId,
      name: "Estimate",
      fieldType: CustomFieldType.Number,
      enumOptions: [],
    });
    h.db.customField.findFirst.mockResolvedValue({ id: nativeFieldId });
    h.db.gitHubProjectMirror.findFirst.mockResolvedValue({
      ...mirror(),
      source: project(),
      observedAt: new Date(project().updatedAt),
    });
  });
  it("records the existing native field and durable provider ID before any marker rename", async () => {
    await executePublication(
      claim(command, {
        inventory: observed(marker(claim())),
        createAttempted: true,
      })
    );
    expect(
      h.db.gitHubProjectFieldMirror.upsert.mock.calls[0][0].create.customFieldId
    ).toBe(nativeFieldId);
    expect(
      h.db.gitHubProjectFieldMirror.upsert.mock.invocationCallOrder[0]
    ).toBeLessThan(h.updateField.mock.invocationCallOrder[0]);
    expect(checkpointPayload().progress.createdFieldId).toBe("F2");
    expect(h.queue.settle).not.toHaveBeenCalled();
    expect(h.createField).not.toHaveBeenCalled();
  });
  it("recovers a crash after rename from the persisted provider ID without another create or rename", async () => {
    let durable: ReturnType<typeof checkpointPayload>;
    h.db.gitHubSyncRequest.updateMany.mockImplementation(({ data }) => {
      if (data.payload) {
        if (h.updateField.mock.calls.length) {
          throw new Error("crash after provider rename");
        }
        durable = structuredClone(data.payload);
      }
      return { count: 1 };
    });
    await expect(
      executePublication(
        claim(command, {
          inventory: observed(marker(claim())),
          createAttempted: true,
        })
      )
    ).rejects.toThrow("crash after provider rename");
    expect(durable.progress.createdFieldId).toBe("F2");
    h.db.gitHubSyncRequest.updateMany.mockResolvedValue({ count: 1 });
    h.updateField.mockClear();
    await executePublication(
      claim(command, { ...durable.progress, inventory: observed("Estimate") })
    );
    expect(h.updateField).not.toHaveBeenCalled();
    expect(h.createField).not.toHaveBeenCalled();
    expect(h.queue.settle).toHaveBeenCalled();
  });
  it("does not finish after an ignored human-name restoration acknowledgement", async () => {
    h.updateField.mockResolvedValue(
      success({ __typename: "ProjectV2Field", id: "F2", name: marker(claim()) })
    );
    await executePublication(
      claim(command, {
        inventory: observed(marker(claim())),
        createAttempted: true,
      })
    );
    expect(h.queue.settle).not.toHaveBeenCalled();
    await executePublication(
      claim(command, {
        inventory: observed(marker(claim())),
        createAttempted: true,
        createdFieldId: "F2",
      })
    );
    expect(h.createField).not.toHaveBeenCalled();
    expect(h.updateField).toHaveBeenCalledTimes(2);
    expect(h.queue.settle).not.toHaveBeenCalled();
  });
  it("settles a cancelled native creation only after complete inventory proves its tombstoned provider field is absent", async () => {
    h.db.customField.findFirst.mockResolvedValue(null);
    h.nativeField.mockResolvedValue(null);
    h.db.gitHubProjectFieldMirror.findFirst.mockResolvedValue({
      providerFieldId: "F2",
      deletedAt: new Date(),
    });
    await executePublication(
      claim(command, {
        inventory: project(),
        createAttempted: true,
        createdFieldId: "F2",
      })
    );
    expect(h.createField).not.toHaveBeenCalled();
    expect(h.updateField).not.toHaveBeenCalled();
    expect(h.queue.settle).toHaveBeenCalled();
  });
});

describe("field creation configuration observation", () => {
  it("keeps an ignored option configuration durable until fresh provider options agree", async () => {
    const configuration = {
      singleSelectOptions: [
        {
          name: "Ready",
          color: "BLUE" as const,
          description: "Exact description",
        },
      ],
    };
    const command = {
      kind: GitHubProjectCommandKind.CreateField,
      name: "Stage",
      dataType: GitHubProjectCustomFieldType.SingleSelect,
      configuration,
    };
    const inventory: GitHubIssueProjectDetail = project();
    inventory.fields.nodes = [
      {
        __typename: "ProjectV2SingleSelectField",
        id: "F2",
        name: "Stage",
        dataType: GitHubProjectCustomFieldType.SingleSelect,
        options: [],
      },
    ];
    await executePublication(
      claim(command, { inventory, createAttempted: true, createdFieldId: "F2" })
    );
    expect(h.updateField).toHaveBeenCalledWith(
      { originalUser: true },
      { fieldId: "F2", name: "Stage", ...configuration }
    );
    expect(h.queue.settle).not.toHaveBeenCalled();
    h.updateField.mockClear();
    inventory.fields.nodes = [
      {
        __typename: "ProjectV2SingleSelectField",
        id: "F2",
        name: "Stage",
        dataType: GitHubProjectCustomFieldType.SingleSelect,
        options: [
          { id: "NEW_OPTION", ...configuration.singleSelectOptions[0] },
        ],
      },
    ];
    await executePublication(
      claim(command, { inventory, createAttempted: true, createdFieldId: "F2" })
    );
    expect(h.updateField).not.toHaveBeenCalled();
    expect(h.createField).not.toHaveBeenCalled();
    expect(h.queue.settle).toHaveBeenCalled();
  });
});
