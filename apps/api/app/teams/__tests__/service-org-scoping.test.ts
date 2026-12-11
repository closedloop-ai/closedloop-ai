import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", async () => {
  const { createDatabaseMockModule } = await import(
    "@/__tests__/fixtures/mock-modules"
  );
  return createDatabaseMockModule();
});

import { TeamRole } from "@repo/api/src/types/teams";
import { mockWithDbAll } from "@/__tests__/utils/db-helpers";
import { teamsService } from "../service";

const ORG_A = "org-a";
const ORG_B = "org-b";
const TEAM_IN_A = "team-in-a";
const USER = "user-1";

type TeamRow = { id: string; organizationId: string };
type MemberRow = { teamId: string; userId: string; role: TeamRole };

type TeamFilter = { organizationId?: string };
type ScalarWhere = {
  id?: string;
  organizationId?: string;
  teamId?: string;
  team?: TeamFilter;
  teamId_userId?: { teamId: string; userId: string };
};

let teams: TeamRow[];
let members: MemberRow[];

function teamClauseMatches(where: ScalarWhere, teamId: string): boolean {
  const wanted = where.team?.organizationId;
  if (wanted === undefined) {
    return true;
  }
  return teams.some((t) => t.id === teamId && t.organizationId === wanted);
}

function buildFakeDb() {
  return {
    team: {
      findFirst: ({ where }: { where: ScalarWhere }) => {
        const row = teams.find((t) => t.id === where.id);
        if (!row) {
          return Promise.resolve(null);
        }
        if (
          where.organizationId !== undefined &&
          where.organizationId !== row.organizationId
        ) {
          return Promise.resolve(null);
        }
        return Promise.resolve({ id: row.id });
      },
    },
    teamMember: {
      findUnique: ({ where }: { where: ScalarWhere }) => {
        const key = where.teamId_userId;
        const row = members.find(
          (m) => m.teamId === key?.teamId && m.userId === key?.userId
        );
        if (!(row && teamClauseMatches(where, row.teamId))) {
          return Promise.resolve(null);
        }
        return Promise.resolve({ role: row.role });
      },
    },
  };
}

describe("teamsService org scoping (ISS-7533)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    teams = [{ id: TEAM_IN_A, organizationId: ORG_A }];
    members = [{ teamId: TEAM_IN_A, userId: USER, role: TeamRole.Admin }];
    mockWithDbAll(buildFakeDb());
  });

  describe("hasRole", () => {
    it("grants an admin in the team's own organization", async () => {
      const allowed = await teamsService.hasRole({
        teamId: TEAM_IN_A,
        organizationId: ORG_A,
        userId: USER,
        requiredRole: TeamRole.Admin,
      });

      expect(allowed).toBe(true);
    });

    it("denies the same membership row when asked from another organization", async () => {
      const allowed = await teamsService.hasRole({
        teamId: TEAM_IN_A,
        organizationId: ORG_B,
        userId: USER,
        requiredRole: TeamRole.Admin,
      });

      expect(allowed).toBe(false);
    });

    it("still enforces the role floor inside the right organization", async () => {
      const allowed = await teamsService.hasRole({
        teamId: TEAM_IN_A,
        organizationId: ORG_A,
        userId: USER,
        requiredRole: TeamRole.Owner,
      });

      expect(allowed).toBe(false);
    });

    it("grants a lower floor to a higher role", async () => {
      const allowed = await teamsService.hasRole({
        teamId: TEAM_IN_A,
        organizationId: ORG_A,
        userId: USER,
        requiredRole: TeamRole.Member,
      });

      expect(allowed).toBe(true);
    });

    it("denies a user with no membership row", async () => {
      const allowed = await teamsService.hasRole({
        teamId: TEAM_IN_A,
        organizationId: ORG_A,
        userId: "stranger",
        requiredRole: TeamRole.Member,
      });

      expect(allowed).toBe(false);
    });
  });

  describe("existsInOrganization", () => {
    it("sees a team in its own organization", async () => {
      await expect(
        teamsService.existsInOrganization(TEAM_IN_A, ORG_A)
      ).resolves.toBe(true);
    });

    it("does not see that team from another organization", async () => {
      await expect(
        teamsService.existsInOrganization(TEAM_IN_A, ORG_B)
      ).resolves.toBe(false);
    });

    it("does not see a team id that does not exist", async () => {
      await expect(
        teamsService.existsInOrganization("no-such-team", ORG_A)
      ).resolves.toBe(false);
    });
  });
});
