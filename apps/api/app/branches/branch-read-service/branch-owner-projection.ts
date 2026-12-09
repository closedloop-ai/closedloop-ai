import {
  BranchIdentityAvailability,
  type BranchOwnerIdentity,
  type BranchPerson,
  BranchPersonProvider,
} from "@repo/api/src/types/branch-identity";
import { GitHubActorType } from "@repo/api/src/types/github-actor";
import { BRANCH_PUSH_METHODS } from "@repo/api/src/types/session-artifact-link";
import { displayUserName } from "@/lib/user-display-name";
import type { NativeUser } from "./collaborator-projection";
import type { BranchIdentityInput } from "./identity-attribution";
import type { SessionBranchIdentityEvidence } from "./session-usage-window";

export type GitHubConnection = {
  userId: string;
  githubUserId: string;
  githubNodeId?: string | null;
  login: string;
  avatarUrl: string | null;
  profileUrl: string | null;
};

export function projectOwner(
  branch: OwnerChainInput,
  connectionsByUserId: ReadonlyMap<string, GitHubConnection>,
  usersById: ReadonlyMap<string, NativeUser>,
  links: readonly PushOwnerEvidence[] = []
): BranchOwnerIdentity {
  const branchPushLinks = links.filter(
    (link) =>
      link.targetId === branch.branchId &&
      isPushMethod(link.branchParticipationMethod)
  );
  const pushLinks = branchPushLinks.filter(
    (link) => link.branchParticipationObservedAt
  );
  const earliestLinks = authoritativeOwnerLinks(branch, pushLinks);
  const resolvedCandidates: BranchPerson[] = [];
  for (const link of earliestLinks) {
    const person = ownerPersonForLink(link, connectionsByUserId, usersById);
    if (!person) {
      continue;
    }
    resolvedCandidates.push(person);
  }
  resolvedCandidates.sort(compareOwnerPeople);
  const complete =
    resolvedCandidates.length > 0 &&
    resolvedCandidates.length === earliestLinks.length;
  const hasPushEvidence =
    branch.firstPushedAt !== null || branchPushLinks.length > 0;
  const earliestPushIdentified =
    branch.firstPushedAt !== null ||
    branchPushLinks.length === pushLinks.length;
  return {
    availability:
      !hasPushEvidence || (complete && earliestPushIdentified)
        ? BranchIdentityAvailability.Complete
        : BranchIdentityAvailability.Incomplete,
    person: resolvedCandidates[0] ?? null,
  };
}

function authoritativeOwnerLinks(
  branch: OwnerChainInput,
  pushLinks: readonly PushOwnerEvidence[]
): readonly PushOwnerEvidence[] {
  if (pushLinks.length <= 1) {
    return pushLinks;
  }
  const earliestPushedAt =
    branch.firstPushedAt?.getTime() ?? earliestObservedPush(pushLinks);
  return pushLinks.filter(
    (link) => link.branchParticipationObservedAt?.getTime() === earliestPushedAt
  );
}

export function gitHubPersonForLogin(
  login: string,
  connectionsByLogin: ReadonlyMap<string, GitHubConnection>,
  usersById: ReadonlyMap<string, NativeUser>
): BranchPerson | null {
  const connection = connectionsByLogin.get(login);
  if (!connection) {
    return null;
  }
  const user = usersById.get(connection.userId);
  return {
    provider: BranchPersonProvider.GitHub,
    id: connection.githubUserId,
    userId: connection.userId,
    login: connection.login,
    displayName: user ? displayUserName(user) : undefined,
    avatarUrl: connection.avatarUrl ?? undefined,
    profileUrl: connection.profileUrl ?? undefined,
    actorType: GitHubActorType.User,
  };
}

function earliestObservedPush(
  pushLinks: readonly SessionBranchIdentityEvidence[]
): number | undefined {
  let earliest: number | undefined;
  for (const link of pushLinks) {
    const observedAt = link.branchParticipationObservedAt?.getTime();
    if (
      observedAt !== undefined &&
      (earliest === undefined || observedAt < earliest)
    ) {
      earliest = observedAt;
    }
  }
  return earliest;
}

export function isPushMethod(method: string | null): boolean {
  return method !== null && BRANCH_PUSH_METHODS.has(method);
}

function ownerPersonForLink(
  link: PushOwnerEvidence,
  connectionsByUserId: ReadonlyMap<string, GitHubConnection>,
  usersById: ReadonlyMap<string, NativeUser>
): BranchPerson | null {
  return ownerPersonForUser(link.pusherUserId, connectionsByUserId, usersById);
}

export function ownerPersonForUser(
  userId: string | null,
  connectionsByUserId: ReadonlyMap<string, GitHubConnection>,
  usersById: ReadonlyMap<string, OwnerUser>
): BranchPerson | null {
  if (!userId) {
    return null;
  }
  const connection = connectionsByUserId.get(userId);
  const user = usersById.get(userId);
  if (connection) {
    return {
      provider: BranchPersonProvider.GitHub,
      id: connection.githubUserId,
      userId,
      login: connection.login,
      displayName: user ? displayUserName(user) : undefined,
      avatarUrl: user?.avatarUrl ?? undefined,
      profileUrl: connection.profileUrl ?? undefined,
    };
  }
  return user
    ? {
        provider: BranchPersonProvider.ClosedLoop,
        id: user.id,
        userId,
        displayName: displayUserName(user),
        avatarUrl: user.avatarUrl ?? undefined,
      }
    : null;
}

function compareOwnerPeople(left: BranchPerson, right: BranchPerson): number {
  return ownerPersonSortKey(left).localeCompare(ownerPersonSortKey(right));
}

function ownerPersonSortKey(person: BranchPerson): string {
  return person.userId
    ? `${BranchPersonProvider.ClosedLoop}:${person.userId}`
    : `${person.provider}:${person.id}`;
}

export type PushOwnerEvidence = SessionBranchIdentityEvidence & {
  pusherUserId: string | null;
};

export type OwnerUser = Pick<
  NativeUser,
  "id" | "email" | "firstName" | "lastName" | "avatarUrl"
>;

export function assigneeOwnerIdentity(
  assigneeId: string | null,
  connectionsByUserId: ReadonlyMap<string, GitHubConnection>,
  usersById: ReadonlyMap<string, OwnerUser>
): BranchOwnerIdentity {
  return {
    availability: BranchIdentityAvailability.Complete,
    person:
      assigneeId && usersById.has(assigneeId)
        ? ownerPersonForUser(assigneeId, connectionsByUserId, usersById)
        : null,
  };
}

type OwnerChainInput = Pick<BranchIdentityInput, "branchId" | "firstPushedAt">;
