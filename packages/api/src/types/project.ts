import { z } from "zod";
import { ArtifactType } from "./artifact.ts";
import type { JsonObject, Priority } from "./common";
import type { CustomFieldValueDetail } from "./custom-field";
import type { GitHubProjectSource } from "./github-issue-sync";
import type { TagSummary } from "./tag";
import type { ProjectTeamOption } from "./teams";
import type { BasicUser } from "./user";

export const ProjectStatus = {
  NotStarted: "NOT_STARTED",
  InProgress: "IN_PROGRESS",
  Completed: "COMPLETED",
  Archived: "ARCHIVED",
} as const;
export type ProjectStatus = (typeof ProjectStatus)[keyof typeof ProjectStatus];

export type Project = {
  id: string;
  organizationId: string;
  name: string;
  description: string | null;
  priority: Priority | null;
  status: ProjectStatus;
  assigneeId: string | null;
  createdById: string;
  slug: string | null;
  targetDate: Date | null;
  codebaseSummary: string | null;
  lastIndexedAt: Date | null;
  settings: JsonObject;
  sortOrder: number | null;
  createdAt: Date;
  updatedAt: Date;
};

export type ProjectWithDetails = Project & {
  githubSource?: GitHubProjectSource;
  assignee?: BasicUser;
  completionPercentage: number;
  completionPopulationEmpty?: boolean;
  teams: ProjectTeamOption[];
  customFields?: CustomFieldValueDetail[];
  tags?: TagSummary[];
};

export type CreateProjectInput = {
  name: string;
  description?: string;
  priority?: Priority;
  status?: ProjectStatus;
  assigneeId?: string | null;
  slug?: string | null;
  targetDate?: Date | null;
  teamIds: string[];
};

export type UpdateProjectInput = {
  id: string;
  name?: string;
  description?: string;
  expectedName?: string;
  expectedDescription?: string;
  expectedStatus?: ProjectStatus;
  expectedPriority?: Priority | null;
  expectedAssigneeId?: string | null;
  priority?: Priority | null;
  status?: ProjectStatus;
  assigneeId?: string | null;
  targetDate?: Date | null;
  teamIds?: string[];
  settings?: JsonObject;
  codebaseSummary?: string | null;
  lastIndexedAt?: Date | null;
};

export type FavoriteResponse = {
  favorited: boolean;
};

export type Repository = {
  id: string;
  projectId: string;
  githubId: number;
  owner: string;
  name: string;
  fullName: string;
  defaultBranch: string;
  isPrimary: boolean;
  createdAt: Date;
  updatedAt: Date;
};

export type RepositoryOverrides = {
  selectedRepoIds: string[];
  primaryRepoId: string;
};

export type ProjectSettings = {
  repositoryOverrides?: RepositoryOverrides;
};

export const repositoryOverridesValidator = z
  .object({
    selectedRepoIds: z.array(z.string().min(1)),
    primaryRepoId: z.string().min(1),
  })
  .refine((value) => value.selectedRepoIds.includes(value.primaryRepoId), {
    message: "primaryRepoId must be one of selectedRepoIds",
    path: ["primaryRepoId"],
  });

export function getProjectSettings(settings: JsonObject): ProjectSettings {
  const result: ProjectSettings = {};
  const override = repositoryOverridesValidator.safeParse(
    settings.repositoryOverrides
  );
  if (override.success) {
    result.repositoryOverrides = override.data;
  }
  return result;
}

export type ResolverTeamRepo = {
  installationRepositoryId: string;
  isDefaultSelected: boolean;
  isPrimary: boolean;
};

export type ResolveProjectRepoDefaultsInput = {
  projectSettings: ProjectSettings;
  teamRepos: ResolverTeamRepo[];
  teamCount: number;
};

export function resolveProjectRepoDefaults(
  input: ResolveProjectRepoDefaultsInput
): RepositoryOverrides | null {
  const { projectSettings, teamRepos, teamCount } = input;
  const poolIds = new Set(teamRepos.map((r) => r.installationRepositoryId));

  const override = projectSettings.repositoryOverrides;
  if (override) {
    const filteredSelected = override.selectedRepoIds.filter((id) =>
      poolIds.has(id)
    );
    if (filteredSelected.includes(override.primaryRepoId)) {
      return {
        selectedRepoIds: filteredSelected,
        primaryRepoId: override.primaryRepoId,
      };
    }
  }

  if (teamCount === 1) {
    const inherited = inheritFromSingleTeam(teamRepos);
    if (inherited) {
      return inherited;
    }
  }

  return null;
}

function inheritFromSingleTeam(
  teamRepos: ResolverTeamRepo[]
): RepositoryOverrides | null {
  const primary = teamRepos.find((r) => r.isPrimary);
  if (!primary) {
    return null;
  }
  const defaults = teamRepos.filter(
    (r) =>
      r.isDefaultSelected ||
      r.installationRepositoryId === primary.installationRepositoryId
  );
  return {
    selectedRepoIds: defaults.map((r) => r.installationRepositoryId),
    primaryRepoId: primary.installationRepositoryId,
  };
}

export const PROJECT_COMPLETION_ARTIFACT_TYPE = ArtifactType.Document;

export const ProjectErrorCode = {
  ProjectTeamRequired: "project_team_required",
} as const;
export type ProjectErrorCode =
  (typeof ProjectErrorCode)[keyof typeof ProjectErrorCode];

export const MAX_PROJECT_TEAMS = 100;

export const PROJECT_TEAM_CAP_MESSAGE = `A project can be linked to at most ${MAX_PROJECT_TEAMS} teams.`;

export function isProjectStatus(value: unknown): value is ProjectStatus {
  return (
    typeof value === "string" &&
    Object.values(ProjectStatus).some((status) => status === value)
  );
}
