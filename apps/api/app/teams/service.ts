import { Result, Status } from "@repo/api/src/types/result";
import type {
  AddTeamMemberInput,
  AddTeamRepositoryInput,
  CreateTeamInput,
  ProjectTeamOption,
  Team,
  TeamRepository,
  TeamWithCounts,
  UpdateTeamInput,
  UpdateTeamMemberInput,
  UpdateTeamRepositoryInput,
} from "@repo/api/src/types/teams";
import { TeamRole } from "@repo/api/src/types/teams";
import { GitHubInstallationStatus, withDb } from "@repo/database";
import {
  basicUserSelect,
  getPrismaErrorCode,
  matchesPrismaP2002Target,
} from "@/lib/db-utils";

export function toTeamWithCounts(team: TeamWithCountsFromDb): TeamWithCounts {
  return {
    ...team,
    memberCount: team._count.members,
    projectCount: team._count.projects,
  };
}

function generateSlug(name: string): string {
  return name
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-|-$/g, "");
}

export const teamsService = {
  findByOrganization(organizationId: string) {
    return withDb((db) =>
      db.team.findMany({
        where: { organizationId },
        include: {
          _count: { select: { members: true, projects: true } },
        },
        orderBy: { createdAt: "desc" },
      })
    );
  },

  listTeamOptions(organizationId: string): Promise<ProjectTeamOption[]> {
    return withDb((db) =>
      db.team.findMany({
        where: { organizationId },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      })
    );
  },

  findById(id: string, organizationId: string) {
    return withDb((db) =>
      db.team.findUnique({
        where: { id, organizationId },
        include: {
          members: {
            include: MEMBER_WITH_USER_INCLUDE,
          },
          _count: { select: { members: true, projects: true } },
        },
      })
    );
  },

  async existsInOrganization(
    id: string,
    organizationId: string
  ): Promise<boolean> {
    const team = await withDb((db) =>
      db.team.findFirst({
        where: { id, organizationId },
        select: { id: true },
      })
    );
    return team !== null;
  },

  async createWithOwner(
    organizationId: string,
    ownerId: string,
    input: CreateTeamInput
  ): Promise<Result<Team, typeof Status.Conflict>> {
    const slug = input.slug || generateSlug(input.name);

    try {
      const team = await withDb.tx(async (tx) => {
        const created = await tx.team.create({
          data: {
            organizationId,
            name: input.name,
            slug,
          },
        });

        await tx.teamMember.create({
          data: {
            teamId: created.id,
            userId: ownerId,
            role: "OWNER",
          },
          select: { id: true },
        });

        return created;
      });
      return Result.ok(team);
    } catch (error) {
      if (isTeamSlugConflictError(error)) {
        return Result.err(Status.Conflict);
      }
      throw error;
    }
  },

  async update(
    id: string,
    organizationId: string,
    input: Omit<UpdateTeamInput, "id">
  ): Promise<Result<Team, typeof Status.NotFound | typeof Status.Conflict>> {
    try {
      const team = await withDb((db) =>
        db.team.update({
          where: { id, organizationId },
          data: input,
        })
      );
      return Result.ok(team);
    } catch (error) {
      if (getPrismaErrorCode(error) === "P2025") {
        return Result.err(Status.NotFound);
      }
      if (isTeamSlugConflictError(error)) {
        return Result.err(Status.Conflict);
      }
      throw error;
    }
  },

  async delete(
    id: string,
    organizationId: string
  ): Promise<Result<true, typeof Status.NotFound>> {
    try {
      await withDb((db) => db.team.delete({ where: { id, organizationId } }));
      return Result.ok(true);
    } catch (error) {
      if (getPrismaErrorCode(error) === "P2025") {
        return Result.err(Status.NotFound);
      }
      throw error;
    }
  },

  getMembers(teamId: string) {
    return withDb((db) =>
      db.teamMember.findMany({
        where: { teamId },
        include: MEMBER_WITH_USER_INCLUDE,
        orderBy: { createdAt: "asc" },
      })
    );
  },

  getMember(teamId: string, userId: string) {
    return withDb((db) =>
      db.teamMember.findUnique({
        where: {
          teamId_userId: { teamId, userId },
        },
        include: MEMBER_WITH_USER_INCLUDE,
      })
    );
  },

  addMember(input: AddTeamMemberInput) {
    return withDb((db) =>
      db.teamMember.create({
        data: {
          teamId: input.teamId,
          userId: input.userId,
          role: input.role ?? "MEMBER",
        },
        include: MEMBER_WITH_USER_INCLUDE,
      })
    );
  },

  updateMemberRole(input: UpdateTeamMemberInput) {
    return withDb((db) =>
      db.teamMember.update({
        where: {
          teamId_userId: { teamId: input.teamId, userId: input.userId },
        },
        data: { role: input.role },
        include: MEMBER_WITH_USER_INCLUDE,
      })
    );
  },

  removeMember(teamId: string, userId: string) {
    return withDb((db) =>
      db.teamMember.delete({
        where: {
          teamId_userId: { teamId, userId },
        },
      })
    );
  },

  async isMember(teamId: string, userId: string): Promise<boolean> {
    const member = await withDb((db) =>
      db.teamMember.findUnique({
        where: {
          teamId_userId: { teamId, userId },
        },
        select: { id: true },
      })
    );
    return member !== null;
  },

  async hasRole(input: {
    teamId: string;
    organizationId: string;
    userId: string;
    requiredRole: TeamRole;
  }): Promise<boolean> {
    const member = await withDb((db) =>
      db.teamMember.findUnique({
        where: {
          teamId_userId: { teamId: input.teamId, userId: input.userId },
          team: { organizationId: input.organizationId },
        },
        select: { role: true },
      })
    );

    if (!member) {
      return false;
    }

    return ROLE_HIERARCHY[member.role] >= ROLE_HIERARCHY[input.requiredRole];
  },

  getRepositories(teamId: string): Promise<TeamRepository[]> {
    return withDb((db) =>
      db.teamRepository.findMany({
        where: { teamId, repository: { removedAt: null } },
        include: TEAM_REPO_INCLUDE,
        orderBy: [
          { isPrimary: "desc" },
          { isDefaultSelected: "desc" },
          { createdAt: "asc" },
        ],
      })
    );
  },

  getRepositoriesByProject(
    projectId: string,
    organizationId: string
  ): Promise<TeamRepository[]> {
    return withDb((db) =>
      db.teamRepository.findMany({
        where: {
          team: {
            organizationId,
            projects: { some: { projectId } },
          },
          repository: { removedAt: null },
        },
        include: TEAM_REPO_INCLUDE,
        orderBy: [
          { isPrimary: "desc" },
          { isDefaultSelected: "desc" },
          { createdAt: "asc" },
        ],
      })
    );
  },

  countTeamsForProject(
    projectId: string,
    organizationId: string
  ): Promise<number> {
    return withDb((db) =>
      db.projectTeam.count({
        where: {
          projectId,
          team: { organizationId },
        },
      })
    );
  },

  addRepository(
    teamId: string,
    organizationId: string,
    input: AddTeamRepositoryInput
  ): Promise<Result<TeamRepository, AddRepositoryError>> {
    return withDb.tx(async (tx) => {
      const installationRepo = await tx.gitHubInstallationRepository.findFirst({
        where: {
          id: input.installationRepositoryId,
          removedAt: null,
          installation: {
            organizationId,
            status: GitHubInstallationStatus.ACTIVE,
          },
        },
        select: { id: true },
      });
      if (!installationRepo) {
        return Result.err(AddRepositoryError.RepoNotAvailable);
      }

      const existing = await tx.teamRepository.findUnique({
        where: {
          teamId_installationRepositoryId: {
            teamId,
            installationRepositoryId: input.installationRepositoryId,
          },
        },
        select: { id: true },
      });
      if (existing) {
        return Result.err(AddRepositoryError.AlreadyAdded);
      }

      const wantsPrimary = input.isPrimary === true;
      const wantsDefault = wantsPrimary || input.isDefaultSelected === true;

      if (wantsPrimary) {
        await tx.teamRepository.updateMany({
          where: { teamId, isPrimary: true },
          data: { isPrimary: false },
        });
      }

      const created = await tx.teamRepository.create({
        data: {
          teamId,
          installationRepositoryId: input.installationRepositoryId,
          isDefaultSelected: wantsDefault,
          isPrimary: wantsPrimary,
        },
        include: TEAM_REPO_INCLUDE,
      });

      return Result.ok(created);
    });
  },

  updateRepository(
    teamId: string,
    teamRepositoryId: string,
    input: UpdateTeamRepositoryInput
  ): Promise<Result<TeamRepository>> {
    return withDb.tx(async (tx) => {
      const existing = await tx.teamRepository.findFirst({
        where: { id: teamRepositoryId, teamId },
        select: { id: true, isDefaultSelected: true, isPrimary: true },
      });
      if (!existing) {
        return Result.err(Status.NotFound);
      }

      const requestedPrimary = input.isPrimary === true;
      const requestedNotPrimary = input.isPrimary === false;

      let nextDefault: boolean;
      let nextPrimary: boolean;

      if (requestedPrimary) {
        nextDefault = true;
        nextPrimary = true;
      } else {
        nextDefault = input.isDefaultSelected ?? existing.isDefaultSelected;
        const carriedPrimary = requestedNotPrimary ? false : existing.isPrimary;
        nextPrimary = nextDefault ? carriedPrimary : false;
      }

      if (nextPrimary && !existing.isPrimary) {
        await tx.teamRepository.updateMany({
          where: { teamId, isPrimary: true, NOT: { id: teamRepositoryId } },
          data: { isPrimary: false },
        });
      }

      const updated = await tx.teamRepository.update({
        where: { id: teamRepositoryId },
        data: { isDefaultSelected: nextDefault, isPrimary: nextPrimary },
        include: TEAM_REPO_INCLUDE,
      });

      return Result.ok(updated);
    });
  },

  async removeRepository(
    teamId: string,
    teamRepositoryId: string
  ): Promise<Result<true>> {
    const result = await withDb((db) =>
      db.teamRepository.deleteMany({
        where: { id: teamRepositoryId, teamId },
      })
    );
    return result.count > 0 ? Result.ok(true) : Result.err(Status.NotFound);
  },
};

const USER_SELECT = {
  ...basicUserSelect.select,
  email: true,
} as const;

const MEMBER_WITH_USER_INCLUDE = {
  user: { select: USER_SELECT },
} as const;

type TeamWithCountsFromDb = {
  id: string;
  organizationId: string;
  name: string;
  slug: string;
  createdAt: Date;
  updatedAt: Date;
  _count: { members: number; projects: number };
};

const TEAM_REPO_INCLUDE = {
  repository: {
    select: {
      id: true,
      installationId: true,
      githubRepoId: true,
      fullName: true,
      name: true,
      owner: true,
      private: true,
    },
  },
} as const;

const ROLE_HIERARCHY: Record<TeamRole, number> = {
  [TeamRole.Owner]: 3,
  [TeamRole.Admin]: 2,
  [TeamRole.Member]: 1,
};

export const AddRepositoryError = {
  RepoNotAvailable: "REPO_NOT_AVAILABLE",
  AlreadyAdded: "ALREADY_ADDED",
} as const;
export type AddRepositoryError =
  (typeof AddRepositoryError)[keyof typeof AddRepositoryError];

export const TEAM_SLUG_CONFLICT_MESSAGE =
  "A team with this slug already exists";

const TEAM_SLUG_CONFLICT_TARGET = "slug";
const TEAM_SLUG_CONFLICT_INDEX = "teams_organization_id_slug_key";

function isTeamSlugConflictError(error: unknown): boolean {
  if (getPrismaErrorCode(error) !== "P2002") {
    return false;
  }

  return matchesPrismaP2002Target(error, (target) => {
    if (Array.isArray(target)) {
      return target.includes(TEAM_SLUG_CONFLICT_TARGET);
    }
    return target === TEAM_SLUG_CONFLICT_INDEX;
  });
}
