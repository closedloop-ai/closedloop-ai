import { GitHubInstallationStatus } from "@repo/api/src/types/github";
import { Prisma } from "@repo/database";
import { describe, expect, it } from "vitest";
import {
  sourceVisibleArtifactLinkWhere,
  sourceVisibleArtifactSql,
  sourceVisibleArtifactWhere,
  sourceVisibleProjectSql,
  sourceVisibleProjectWhere,
} from "./source-access";

const org = "01900000-0000-7000-8000-000000000001";
describe("provider source visibility authority", () => {
  it("keeps native documents and requires active, same-org, nonremoved GitHub source access", () => {
    expect(sourceVisibleArtifactWhere(org)).toEqual({
      OR: [
        { githubIssueMirror: { is: null } },
        {
          githubIssueMirror: {
            is: {
              organizationId: org,
              sourceAccessLostAt: null,
              repository: {
                removedAt: null,
                installation: {
                  organizationId: org,
                  status: GitHubInstallationStatus.Active,
                },
              },
            },
          },
        },
      ],
    });
  });
  it("does not treat admin disabling synchronization as revoking source content", () => {
    const predicate = JSON.stringify(sourceVisibleArtifactWhere(org));
    expect(predicate).not.toContain("enabled");
    expect(predicate).not.toContain("githubIssueSyncConfig");
    expect(predicate).not.toContain("issueSync");
  });
  it("retains source access checks for UUID-only internal version reads", () => {
    expect(sourceVisibleArtifactWhere()).toMatchObject({
      OR: [
        { githubIssueMirror: { is: null } },
        {
          githubIssueMirror: {
            is: {
              sourceAccessLostAt: null,
              repository: {
                removedAt: null,
                installation: { status: GitHubInstallationStatus.Active },
              },
            },
          },
        },
      ],
    });
  });
  it("requires an active installation for mirrored Projects, including empty Projects", () => {
    const predicate = sourceVisibleProjectWhere(org);
    expect(predicate).toEqual({
      OR: [
        { githubProjectMirror: { is: null } },
        {
          githubProjectMirror: {
            is: {
              organizationId: org,
              installation: {
                organizationId: org,
                status: GitHubInstallationStatus.Active,
              },
            },
          },
        },
      ],
    });
    expect(JSON.stringify(predicate)).not.toContain("repositories");
  });
  it("checks both endpoints on direct, reverse and cached graph reads", () => {
    expect(sourceVisibleArtifactLinkWhere(org)).toEqual({
      source: {
        is: { organizationId: org, AND: [sourceVisibleArtifactWhere(org)] },
      },
      target: {
        is: { organizationId: org, AND: [sourceVisibleArtifactWhere(org)] },
      },
    });
  });
  it("uses bound SQL values and excludes missing, revoked, foreign and transferred-away issue sources", () => {
    const sql = sourceVisibleArtifactSql(Prisma.sql`a.id`, org);
    expect(sql.sql).toContain("gm.artifact_id = a.id");
    expect(sql.sql).toContain("gm.source_access_lost_at IS NOT NULL");
    expect(sql.sql).toContain("gr.removed_at IS NOT NULL");
    expect(sql.sql).toContain("gi.id IS NULL");
    expect(sql.sql).toContain("gi.organization_id IS DISTINCT FROM");
    expect(sql.sql).toContain("gm.organization_id <>");
    expect(sql.sql).not.toContain(org);
    expect(sql.values).toEqual([org, org, GitHubInstallationStatus.Active]);
  });
  it("does not infer Project access from a nonempty repository list", () => {
    const sql = sourceVisibleProjectSql(Prisma.sql`p.id`, org);
    expect(sql.sql).toContain("gp.installation_id");
    expect(sql.sql).toContain("gi.id IS NULL");
    expect(sql.sql).toContain("gi.organization_id IS DISTINCT FROM");
    expect(sql.sql).not.toContain("repositories");
    expect(sql.values).toEqual([org, org, GitHubInstallationStatus.Active]);
  });
});
