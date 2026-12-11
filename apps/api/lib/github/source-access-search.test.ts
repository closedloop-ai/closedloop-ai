import { GitHubInstallationStatus } from "@repo/api/src/types/github";
import { ProjectStatus } from "@repo/api/src/types/project";
import { SearchEntityType } from "@repo/api/src/types/search-entity-kind";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  db: {
    artifact: { findMany: vi.fn() },
    project: { findMany: vi.fn() },
    comment: { findMany: vi.fn() },
  },
}));
vi.mock("@repo/database", async (original) => ({
  ...(await original<object>()),
  withDb: (fn: (db: typeof h.db) => unknown) => fn(h.db),
}));

import { reauthorizeHits } from "@/app/search/search-fts-service";

const org = "01900000-0000-7000-8000-000000000001";
function candidate(
  id: string,
  entityType: SearchEntityType = SearchEntityType.Document
) {
  return {
    entity_id: id,
    entity_type: entityType,
    title: id,
    snippet: "retained provider content",
    rank: 1,
    updated_at: new Date(),
    slug: id,
    entity_subtype: null,
    team_id: null,
    anchor_entity_id: null,
  };
}
function mirror(
  status: GitHubInstallationStatus = GitHubInstallationStatus.Active
) {
  return {
    organizationId: org,
    sourceAccessLostAt: null,
    repository: {
      removedAt: null,
      installation: { organizationId: org, status },
    },
  };
}
function artifact(id: string, githubIssueMirror: unknown) {
  return { id, organizationId: org, githubIssueMirror, branch: null };
}
beforeEach(() => {
  h.db.artifact.findMany.mockResolvedValue([]);
  h.db.project.findMany.mockResolvedValue([]);
  h.db.comment.findMany.mockResolvedValue([]);
});
describe("search projection reauthorization after source access changes", () => {
  it("drops retained index hits immediately for removed repos, suspended installations and transferred-away issues", async () => {
    const rows = [
      artifact("native", null),
      artifact("active", mirror()),
      artifact("removed", {
        ...mirror(),
        repository: { ...mirror().repository, removedAt: new Date() },
      }),
      artifact("suspended", mirror(GitHubInstallationStatus.Suspended)),
      artifact("uninstalled", mirror(GitHubInstallationStatus.Uninstalled)),
      artifact("transferred", { ...mirror(), sourceAccessLostAt: new Date() }),
      artifact("foreign", {
        ...mirror(),
        repository: {
          ...mirror().repository,
          installation: {
            organizationId: "other",
            status: GitHubInstallationStatus.Active,
          },
        },
      }),
    ];
    h.db.artifact.findMany.mockImplementation(({ where }) =>
      rows.filter((row) => matches(row, where))
    );
    const allowed = await reauthorizeHits(
      org,
      rows.map((row) => candidate(row.id))
    );
    expect([...allowed]).toEqual([
      `${SearchEntityType.Document}:native`,
      `${SearchEntityType.Document}:active`,
    ]);
  });
  it("keeps accessible source content when sync is disabled, while rejecting historical unbound Project mirrors", async () => {
    const rows = [
      {
        id: "native",
        organizationId: org,
        status: ProjectStatus.NotStarted,
        githubProjectMirror: null,
      },
      {
        id: "empty-accessible",
        organizationId: org,
        status: ProjectStatus.NotStarted,
        githubProjectMirror: {
          organizationId: org,
          installation: {
            organizationId: org,
            status: GitHubInstallationStatus.Active,
          },
          repositories: [],
          organization: { githubIssueSyncConfig: { enabled: false } },
        },
      },
      {
        id: "unbound",
        organizationId: org,
        status: ProjectStatus.NotStarted,
        githubProjectMirror: { organizationId: org, installation: null },
      },
      {
        id: "suspended",
        organizationId: org,
        status: ProjectStatus.NotStarted,
        githubProjectMirror: {
          organizationId: org,
          installation: {
            organizationId: org,
            status: GitHubInstallationStatus.Suspended,
          },
        },
      },
    ];
    h.db.project.findMany.mockImplementation(({ where }) =>
      rows.filter((row) => matches(row, where))
    );
    expect([
      ...(await reauthorizeHits(
        org,
        rows.map((row) => candidate(row.id, SearchEntityType.Project))
      )),
    ]).toEqual([
      `${SearchEntityType.Project}:native`,
      `${SearchEntityType.Project}:empty-accessible`,
    ]);
  });
  it("also removes indexed comments anchored on restricted source issues", async () => {
    const rows = [
      {
        id: "visible-comment",
        deletedAt: null,
        thread: { organizationId: org, artifact: artifact("active", mirror()) },
      },
      {
        id: "restricted-comment",
        deletedAt: null,
        thread: {
          organizationId: org,
          artifact: artifact("lost", {
            ...mirror(),
            sourceAccessLostAt: new Date(),
          }),
        },
      },
    ];
    h.db.comment.findMany.mockImplementation(({ where }) =>
      rows.filter((row) => matches(row, where))
    );
    expect([
      ...(await reauthorizeHits(
        org,
        rows.map((row) => candidate(row.id, SearchEntityType.Comment))
      )),
    ]).toEqual([`${SearchEntityType.Comment}:visible-comment`]);
  });
});

function matches(row: unknown, where: unknown): boolean {
  if (where === null || typeof where !== "object") {
    return row === where;
  }
  return Object.entries(where).every(([key, value]) => {
    if (value === undefined) {
      return true;
    }
    if (key === "OR") {
      return (value as unknown[]).some((branch) => matches(row, branch));
    }
    if (key === "AND") {
      return (value as unknown[]).every((branch) => matches(row, branch));
    }
    if (key === "NOT") {
      return !matches(row, value);
    }
    if (key === "is") {
      return matches(row, value);
    }
    if (key === "in") {
      return (value as unknown[]).includes(row);
    }
    if (key === "not") {
      return !matches(row, value);
    }
    if (!(row && typeof row === "object")) {
      return false;
    }
    return matches(Reflect.get(row, key), value);
  });
}
