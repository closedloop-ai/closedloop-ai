import { AgentSessionBulkAssignField } from "@repo/api/src/types/agent-session-bulk-assign";
import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { createHttpAgentSessionsDataSource } from "@repo/app/agents/data-source/agent-sessions-data-source";
import {
  SESSIONS_PRIORITY_COLUMN_ID,
  SESSIONS_STATUS_COLUMN_ID,
} from "@repo/app/agents/lib/sessions-table-columns";
import { describe, expect, it } from "vitest";
import {
  CLOUD_STUB_ROW_COUNT,
  cloudStubRowName,
  sessionsListStubBody,
  sessionsListStubBodyFor,
} from "../../../../test/e2e/helpers/sessions-list-cloud-stub";
import {
  assignedProject,
  FILED_PROJECT,
  LIST_SESSION_ID,
  listProjectSessionRow,
  movedProject,
  TARGET_PROJECT,
} from "../../../../test/e2e/helpers/sessions-list-project-writes";
import { createDesktopCloudPrimaryAgentSessionsDataSource } from "../desktop-agent-sessions-data-source";

const USER_ID = "user-stub";
const LIMIT = 25;
const ROW_NAMES = Array.from({ length: CLOUD_STUB_ROW_COUNT }, (_, index) =>
  cloudStubRowName(index)
);

function stubbedCloudPrimarySource(
  answer: (params: URLSearchParams) => unknown = (params) =>
    sessionsListStubBody(params, USER_ID)
) {
  const asked: string[] = [];
  const cloudSource = createHttpAgentSessionsDataSource({
    get: <T>(path: string) => {
      asked.push(path);
      const params = new URL(path, "http://stub.invalid").searchParams;
      return Promise.resolve(answer(params) as T);
    },
  });
  const source = createDesktopCloudPrimaryAgentSessionsDataSource({
    cloudSource,
    identity: { organizationId: "org-stub", userId: USER_ID },
    localSource: {
      scope: "local-unused",
      listPage: () => Promise.reject(new Error("listPage unused")),
      listGroups: () => Promise.reject(new Error("listGroups unused")),
      list: () => Promise.reject(new Error("local list unused")),
      detail: () => Promise.reject(new Error("local detail unused")),
      usage: () => Promise.reject(new Error("local usage unused")),
      analytics: () => Promise.reject(new Error("local analytics unused")),
      pageData: () => Promise.reject(new Error("local pageData unused")),
    },
  });
  return { asked, source };
}

describe("the ISS-14076 spec's cloud stub, read by the Desktop Sessions source", () => {
  it("serves a keyset page whose rows carry the names the spec looks for", async () => {
    const { asked, source } = stubbedCloudPrimarySource();

    const page = await source.listPage?.({ filters: {}, limit: LIMIT });

    expect(page?.items.map((item) => item.name)).toEqual(ROW_NAMES);
    expect(page?.hasMore).toBe(false);
    expect(asked.some((path) => path.includes("pageMode=keyset"))).toBe(true);
  });

  it("serves one Priority group header counting every row", async () => {
    const { asked, source } = stubbedCloudPrimarySource();

    const groups = await source.listGroups?.({
      filters: {},
      groupBy: SESSIONS_PRIORITY_COLUMN_ID,
      limit: LIMIT,
    });

    expect(groups?.groups).toEqual([
      { key: null, count: CLOUD_STUB_ROW_COUNT },
    ]);
    expect(groups?.total).toBe(CLOUD_STUB_ROW_COUNT);
    expect(asked.some((path) => path.includes("view=groups"))).toBe(true);
  });

  it("ISS-14076 AC-7 serves one inactive Status group holding one Priority subgroup", async () => {
    const { asked, source } = stubbedCloudPrimarySource();

    const groups = await source.listGroups?.({
      filters: {},
      groupBy: SESSIONS_STATUS_COLUMN_ID,
      secondaryGroupBy: SESSIONS_PRIORITY_COLUMN_ID,
      limit: LIMIT,
    });

    expect(groups?.groups).toEqual([
      {
        key: SESSION_STATUS.INACTIVE,
        count: CLOUD_STUB_ROW_COUNT,
        subgroups: [{ key: null, count: CLOUD_STUB_ROW_COUNT }],
      },
    ]);
    expect(
      asked.some(
        (path) =>
          path.includes("groupBy=status") &&
          path.includes("secondaryGroupBy=priority")
      )
    ).toBe(true);
  });

  it("serves the legacy list the combined page read issues", async () => {
    const { source } = stubbedCloudPrimarySource();

    const list = await source.list({ limit: LIMIT, offset: 0 });

    expect(list.items.map((item) => item.name)).toEqual(ROW_NAMES);
    expect(list.total).toBe(CLOUD_STUB_ROW_COUNT);
  });
});

describe("ISS-13570 the project stand-in's list, read by the Desktop Sessions source", () => {
  it("serves its one filed session as a keyset page the cloud-primary source parses", async () => {
    const { source } = stubbedCloudPrimarySource((params) =>
      sessionsListStubBodyFor(params, [
        listProjectSessionRow(FILED_PROJECT, USER_ID),
      ])
    );

    const page = await source.listPage?.({ filters: {}, limit: LIMIT });

    expect(page?.items.map((item) => [item.id, item.project])).toEqual([
      [LIST_SESSION_ID, FILED_PROJECT],
    ]);
  });
});

describe("ISS-13570 the Sessions list project stand-in's writes", () => {
  it("files the session into no project for a batch-move with a null target", () => {
    expect(
      movedProject({
        artifactId: LIST_SESSION_ID,
        targetProjectId: null,
        includeDownstream: false,
        expectedProjectId: FILED_PROJECT.id,
        surface: ArtifactStatusEditSurface.InlineCell,
      })
    ).toBeNull();
    expect(
      movedProject({
        artifactId: LIST_SESSION_ID,
        targetProjectId: TARGET_PROJECT.id,
      })
    ).toEqual(TARGET_PROJECT);
  });

  it("files the session into no project for a bulk-assign with a null value", () => {
    expect(
      assignedProject({
        sessionIds: [LIST_SESSION_ID],
        field: AgentSessionBulkAssignField.Project,
        value: null,
      })
    ).toBeNull();
  });

  it("leaves the session where it is for a write that names another session or an unknown project", () => {
    expect(
      movedProject({ artifactId: "other-session", targetProjectId: null })
    ).toBeUndefined();
    expect(
      movedProject({ artifactId: LIST_SESSION_ID, targetProjectId: "unknown" })
    ).toBeUndefined();
    expect(
      assignedProject({
        sessionIds: ["other-session"],
        field: AgentSessionBulkAssignField.Project,
        value: null,
      })
    ).toBeUndefined();
  });
});
