import {
  type GitHubActorType,
  GitHubActorType as GitHubActorTypeValue,
} from "./github-actor.ts";

export const BranchIdentityAvailability = {
  Complete: "complete",
  Incomplete: "incomplete",
  Unavailable: "unavailable",
} as const;
export type BranchIdentityAvailability =
  (typeof BranchIdentityAvailability)[keyof typeof BranchIdentityAvailability];

export const BranchPersonProvider = {
  ClosedLoop: "closedloop",
  GitHub: "github",
} as const;
export type BranchPersonProvider =
  (typeof BranchPersonProvider)[keyof typeof BranchPersonProvider];

export const BranchCollaboratorSource = {
  PullRequestAuthors: "pull_request_authors",
  Pushes: "pushes",
  PullRequestComments: "pull_request_comments",
  BranchComments: "branch_comments",
  SessionComments: "session_comments",
} as const;
export type BranchCollaboratorSource =
  (typeof BranchCollaboratorSource)[keyof typeof BranchCollaboratorSource];

export type BranchPerson = {
  provider: BranchPersonProvider;
  id: string;
  userId?: string;
  login?: string;
  displayName?: string;
  avatarUrl?: string;
  profileUrl?: string;
  actorType?: GitHubActorType;
};

export type BranchOwnerIdentity = {
  availability: BranchIdentityAvailability;
  person: BranchPerson | null;
};

export type SourceCollaborators<TSource extends string> = {
  availability: BranchIdentityAvailability;
  people: BranchPerson[];
  sources: Record<TSource, BranchIdentityAvailability>;
};
export type BranchCollaborators = SourceCollaborators<BranchCollaboratorSource>;

export type BranchPersonCandidate = {
  person?: BranchPerson;
  actorType?: GitHubActorType;
};

export function projectArtifactPeople<TSource extends string>(
  candidates: readonly BranchPersonCandidate[],
  sources: Record<TSource, BranchIdentityAvailability>
): SourceCollaborators<TSource> {
  const peopleByKey = new Map<string, BranchPerson>();
  let hasUnclassifiedCandidate = false;
  for (const candidate of candidates) {
    const person = candidate.person;
    if (!person) {
      hasUnclassifiedCandidate = true;
      continue;
    }
    if (person.provider === BranchPersonProvider.GitHub) {
      const actorType = candidate.actorType ?? person.actorType;
      if (actorType === GitHubActorTypeValue.Bot) {
        continue;
      }
      if (!isHumanGitHubActor(actorType)) {
        hasUnclassifiedCandidate = true;
        continue;
      }
    }
    const key = branchPersonKey(person);
    const existing = peopleByKey.get(key);
    peopleByKey.set(key, existing ? preferPerson(existing, person) : person);
  }
  const people = [...peopleByKey.values()].sort(compareBranchPeople);
  const sourceAvailability = Object.values(sources);
  const unavailableSources = sourceAvailability.filter(
    (value) => value === BranchIdentityAvailability.Unavailable
  ).length;
  let availability: BranchIdentityAvailability =
    BranchIdentityAvailability.Complete;
  if (unavailableSources === sourceAvailability.length && people.length === 0) {
    availability = BranchIdentityAvailability.Unavailable;
  } else if (
    hasUnclassifiedCandidate ||
    sourceAvailability.some(
      (value) => value !== BranchIdentityAvailability.Complete
    )
  ) {
    availability = BranchIdentityAvailability.Incomplete;
  }
  return { availability, people, sources };
}

export function isHumanGitHubActor(
  actorType: GitHubActorType | undefined
): boolean {
  return (
    actorType === GitHubActorTypeValue.User ||
    actorType === GitHubActorTypeValue.Mannequin ||
    actorType === GitHubActorTypeValue.EnterpriseUserAccount
  );
}

function compareBranchPeople(left: BranchPerson, right: BranchPerson): number {
  return branchPersonKey(left).localeCompare(branchPersonKey(right));
}

export function branchPersonKey(person: BranchPerson): string {
  return person.userId
    ? `${BranchPersonProvider.ClosedLoop}:${person.userId}`
    : `${person.provider}:${person.id}`;
}

function preferPerson(left: BranchPerson, right: BranchPerson): BranchPerson {
  if (
    left.provider === BranchPersonProvider.GitHub &&
    right.provider !== BranchPersonProvider.GitHub
  ) {
    return left;
  }
  if (
    right.provider === BranchPersonProvider.GitHub &&
    left.provider !== BranchPersonProvider.GitHub
  ) {
    return right;
  }
  return providerIdentityKey(left).localeCompare(providerIdentityKey(right)) <=
    0
    ? left
    : right;
}

function providerIdentityKey(person: BranchPerson): string {
  return `${person.provider}:${person.id}`;
}

export const projectBranchPeople = projectArtifactPeople;
