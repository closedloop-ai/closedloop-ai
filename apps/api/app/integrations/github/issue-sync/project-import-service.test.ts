import { GitHubIssueSyncState } from "@repo/api/src/types/github-issue-sync";
import { ProjectStatus } from "@repo/api/src/types/project";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  db: {
    gitHubIssueSyncConfig: { findUnique: vi.fn() },
    gitHubInstallationRepository: { findFirst: vi.fn(), findMany: vi.fn() },
    gitHubInstallation: { findFirst: vi.fn() },
    gitHubProjectMirror: {
      findFirst: vi.fn(),
      upsert: vi.fn(),
      update: vi.fn(),
    },
    gitHubIssueMirror: { findMany: vi.fn() },
    project: { updateMany: vi.fn() },
    teamRepository: { findMany: vi.fn() },
    $executeRaw: vi.fn(),
  },
  create: vi.fn(),
  refreshStatusMapping: vi.fn(),
}));
vi.mock("@repo/database", () => ({
  GitHubInstallationStatus: { ACTIVE: "ACTIVE" },
  Prisma: { DbNull: "DbNull" },
  withDb: Object.assign((fn: (db: typeof h.db) => unknown) => fn(h.db), {
    tx: (fn: (db: typeof h.db) => unknown) => fn(h.db),
  }),
}));
vi.mock("@/app/projects/service", () => ({
  projectsService: { create: h.create },
}));
vi.mock("./status-mapping-worker", () => ({
  githubIssueStatusMappingWorker: { refresh: h.refreshStatusMapping },
}));
vi.mock("./project-publication-service", () => ({
  projectSourceStatus: (closed: boolean) =>
    closed ? ProjectStatus.Completed : ProjectStatus.NotStarted,
}));

import { githubProjectImportService } from "./project-import-service";

const org = "01900000-0000-7000-8000-000000000001";
const repo = "01900000-0000-7000-8000-000000000002";
const actor = "01900000-0000-7000-8000-000000000003";
const done: { hasNextPage: boolean; endCursor: string | null } = {
  hasNextPage: false,
  endCursor: null,
};
function source() {
  return {
    __typename: "ProjectV2" as const,
    id: "P1",
    title: "Delivery",
    number: 1,
    url: "https://github.com/orgs/closedloop-ai/projects/1",
    closed: false,
    shortDescription: "Description",
    readme: "# Readme",
    updatedAt: "2026-12-04T00:00:00Z",
    owner: { id: "O1", login: "closedloop-ai" },
    repositories: {
      nodes: [{ id: "R1", nameWithOwner: "closedloop-ai/closedloop-ai" }],
      pageInfo: done,
    },
    fields: {
      nodes: [
        {
          __typename: "ProjectV2Field",
          id: "F1",
          name: "Estimate",
          dataType: "NUMBER",
        },
      ],
      pageInfo: done,
    },
    items: {
      nodes: [
        {
          id: "ITEM1",
          type: "ISSUE",
          isArchived: false,
          content: { __typename: "Issue", id: "I1" },
          fieldValues: {
            nodes: [
              {
                __typename: "ProjectV2ItemFieldNumberValue",
                id: "V1",
                number: 0,
                field: { id: "F1" },
              },
            ],
            pageInfo: done,
          },
        },
      ],
      pageInfo: done,
    },
  };
}
function existing(overrides: object = {}) {
  return {
    id: "mirror",
    projectId: "native-project",
    observedAt: new Date("2026-12-03T00:00:00Z"),
    confirmed: {
      name: "Delivery",
      description: "Description",
      status: ProjectStatus.NotStarted,
    },
    project: {
      name: "Delivery",
      description: "Description",
      status: ProjectStatus.NotStarted,
    },
    repositories: [{ id: "another-repository" }],
    ...overrides,
  };
}
function imported() {
  return h.db.gitHubProjectMirror.upsert.mock.calls.at(-1)?.[0].update;
}
beforeEach(() => {
  h.refreshStatusMapping.mockResolvedValue(undefined);
  h.db.gitHubIssueSyncConfig.findUnique.mockResolvedValue({
    enabled: true,
    configuredById: actor,
  });
  h.db.gitHubInstallationRepository.findFirst.mockResolvedValue({
    id: repo,
    installationId: "installation",
  });
  h.db.gitHubInstallation.findFirst.mockResolvedValue({
    id: "installation",
    accountLogin: "closedloop-ai",
  });
  h.db.gitHubInstallationRepository.findMany.mockResolvedValue([{ id: repo }]);
  h.db.gitHubProjectMirror.findFirst.mockResolvedValue(null);
  h.db.gitHubProjectMirror.upsert.mockResolvedValue({ id: "mirror" });
  h.db.teamRepository.findMany.mockResolvedValue([{ teamId: "team" }]);
  h.db.gitHubIssueMirror.findMany.mockImplementation(({ where }) =>
    where.organizationId === org
      ? [{ id: "issue-mirror" }]
      : [{ id: "other-org-issue" }]
  );
  h.create.mockResolvedValue({ ok: true, value: { id: "native-project" } });
});

describe("native GitHub Project imports", () => {
  it("creates through the existing native Project service with repository teams", async () => {
    await githubProjectImportService.import(org, repo, source());
    expect(h.create).toHaveBeenCalledWith(org, actor, {
      name: "Delivery",
      description: "Description",
      status: ProjectStatus.NotStarted,
      teamIds: ["team"],
    });
    expect(imported().source).toMatchObject({
      fields: source().fields,
      items: source().items,
      readme: "# Readme",
    });
    expect(imported().state).toBe(GitHubIssueSyncState.Current);
    expect(h.db.gitHubProjectMirror.update).toHaveBeenCalledWith({
      select: { id: true },
      where: { id: "mirror", organizationId: org },
      data: { issues: { set: [{ id: "issue-mirror" }] } },
    });
  });
  it("uses actual source repository associations instead of the read context", async () => {
    h.db.gitHubProjectMirror.findFirst.mockResolvedValue(existing());
    await githubProjectImportService.import(org, repo, source());
    expect(imported().source.repositoryIds).toBeUndefined();
    expect(imported().repositories).toEqual({ set: [{ id: repo }] });
    expect(h.create).not.toHaveBeenCalled();
  });
  it("keeps independent local edits and the previous base for conflicting fields", async () => {
    h.db.gitHubProjectMirror.findFirst.mockResolvedValue(
      existing({
        project: {
          name: "Local title",
          description: "Local only",
          status: ProjectStatus.NotStarted,
        },
      })
    );
    await githubProjectImportService.import(org, repo, {
      ...source(),
      title: "Remote title",
    });
    expect(h.db.project.updateMany).toHaveBeenCalledWith({
      where: { id: "native-project", organizationId: org },
      data: {
        name: "Local title",
        description: "Local only",
        status: ProjectStatus.NotStarted,
      },
    });
    expect(imported()).toMatchObject({
      state: GitHubIssueSyncState.Conflict,
      confirmed: { name: "Delivery" },
      conflict: { name: { local: "Local title", remote: "Remote title" } },
    });
  });
  it("does not replace native issue relations from incomplete Project pages", async () => {
    const partial = source();
    partial.items.pageInfo = { hasNextPage: true, endCursor: "next" };
    await githubProjectImportService.import(org, repo, partial);
    expect(imported().state).toBe(GitHubIssueSyncState.Syncing);
    expect(h.db.gitHubIssueMirror.findMany).not.toHaveBeenCalled();
    expect(h.db.gitHubProjectMirror.update).not.toHaveBeenCalled();
  });
  it("does not mark a Project current before item field values finish", async () => {
    const partial = source();
    partial.items.nodes[0].fieldValues.pageInfo = {
      hasNextPage: true,
      endCursor: "next",
    };
    await githubProjectImportService.import(org, repo, partial);
    expect(imported().state).toBe(GitHubIssueSyncState.Syncing);
    expect(h.db.gitHubProjectMirror.update).not.toHaveBeenCalled();
  });
  it("preserves newer remote state while associating a second repository", async () => {
    const newer = existing({ observedAt: new Date("2026-12-05T00:00:00Z") });
    h.db.gitHubProjectMirror.findFirst.mockResolvedValue(newer);
    expect(
      await githubProjectImportService.import(org, repo, source())
    ).toEqual(newer);
    expect(h.db.gitHubProjectMirror.upsert).not.toHaveBeenCalled();
    expect(h.db.project.updateMany).not.toHaveBeenCalled();
    expect(h.db.gitHubProjectMirror.update).not.toHaveBeenCalled();
  });
  it("keeps teamless imports pending without creating hidden teamless Projects", async () => {
    h.db.teamRepository.findMany.mockResolvedValue([]);
    expect(
      await githubProjectImportService.import(org, repo, source())
    ).toBeNull();
    expect(h.create).not.toHaveBeenCalled();
    expect(h.db.gitHubProjectMirror.upsert).not.toHaveBeenCalled();
  });
  it("rejects repository ownership outside the organization before mutation", async () => {
    h.db.gitHubInstallationRepository.findFirst.mockImplementation(
      ({ where }) =>
        !where.installation.organizationId ||
        where.installation.organizationId === "other-org"
          ? { id: repo }
          : null
    );
    expect(
      await githubProjectImportService.import(org, repo, source())
    ).toBeNull();
    expect(h.create).not.toHaveBeenCalled();
    expect(h.db.$executeRaw).not.toHaveBeenCalled();
  });
  it("does not create or update native Projects after sync is disabled", async () => {
    h.db.gitHubIssueSyncConfig.findUnique.mockResolvedValue({ enabled: false });
    expect(
      await githubProjectImportService.import(org, repo, source())
    ).toBeNull();
    expect(h.db.gitHubProjectMirror.findFirst).not.toHaveBeenCalled();
  });
});
