import {
  type GitHubRepository,
  GitHubRepositorySource,
} from "@repo/api/src/types/github";
import {
  type TeamMember,
  type TeamRepository,
  TeamRole,
  type TeamWithCounts,
} from "@repo/api/src/types/teams";
import { ApproverRole, type User } from "@repo/api/src/types/user";
import type {
  FixtureRequestContext,
  FixtureRoute,
} from "../../../shared/storybook/fixture-fetch";

const FIXED_DATE = new Date("2026-10-19");

export function makeUser(id: string): User {
  return {
    id,
    clerkId: `clerk-${id}`,
    organizationId: "org_test",
    email: `${id}@example.com`,
    firstName: id,
    lastName: "Tester",
    avatarUrl: null,
    phoneNumber: null,
    role: ApproverRole.Engineer,
    linearId: null,
    slackId: null,
    githubUsername: null,
    active: true,
    createdAt: FIXED_DATE,
    updatedAt: FIXED_DATE,
  };
}

export function makeTeam(
  overrides: Partial<TeamWithCounts> = {}
): TeamWithCounts {
  return {
    id: "team-a",
    organizationId: "org_test",
    name: "Engineering",
    slug: "engineering",
    memberCount: 1,
    projectCount: 0,
    createdAt: FIXED_DATE,
    updatedAt: FIXED_DATE,
    ...overrides,
  };
}

export function makeMember(
  userId: string,
  role: TeamRole = TeamRole.Member,
  teamId = "team-a"
): TeamMember {
  const user = makeUser(userId);
  return {
    id: `m-${userId}`,
    teamId,
    userId,
    role,
    createdAt: FIXED_DATE,
    user: {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      avatarUrl: user.avatarUrl,
    },
  };
}

export function makeGithubRepo(
  id: string,
  source: GitHubRepositorySource = GitHubRepositorySource.Installation
): GitHubRepository {
  return {
    id,
    fullName: `acme/${id}`,
    name: id,
    owner: "acme",
    private: false,
    githubRepoId: `gh-${id}`,
    lastPushedAt: null,
    source,
  };
}

export function makeTeamRepo(
  id: string,
  flags: { isDefaultSelected: boolean; isPrimary: boolean },
  teamId = "team-a"
): TeamRepository {
  return {
    id: `tr-${id}`,
    teamId,
    installationRepositoryId: id,
    isDefaultSelected: flags.isDefaultSelected,
    isPrimary: flags.isPrimary,
    createdAt: FIXED_DATE,
    updatedAt: FIXED_DATE,
    repository: {
      id,
      installationId: "inst-1",
      githubRepoId: `gh-${id}`,
      fullName: `acme/${id}`,
      name: id,
      owner: "acme",
      private: false,
    },
  };
}

export type RecordedCall = { method: string; path: string; body: unknown };

export function createRouteRecorder() {
  const calls: RecordedCall[] = [];
  const route = (
    method: string,
    path: string,
    respond: (context: FixtureRequestContext) => unknown,
    failure?: () => { status: number; error: string } | undefined
  ): FixtureRoute => {
    let decided: { status: number; error: string } | undefined;
    return {
      method,
      path,
      get status() {
        decided = failure?.();
        return decided?.status;
      },
      get error() {
        return decided?.error;
      },
      respond: (context) => {
        calls.push({
          method: context.method,
          path: context.pathname,
          body: context.body,
        });
        return respond(context);
      },
    };
  };
  const writes = () => calls.filter((call) => call.method !== "GET");
  return { calls, route, writes };
}
