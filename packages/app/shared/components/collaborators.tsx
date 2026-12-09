"use client";

import {
  BranchPersonProvider,
  branchPersonKey,
  type SourceCollaborators,
} from "@repo/api/src/types/branch-identity";
import { getInitials } from "@repo/app/shared/lib/user-utils";
import { GridEmptyValue } from "@repo/design-system/components/ui/grid-table-card";
import {
  PERSON_AVATAR_PRIMARY_FALLBACK_CLASS_NAME,
  PersonAvatar,
  PersonOverflowChip,
  PersonOverflowChipAccessibility,
  personNameList,
} from "@repo/design-system/components/ui/person-avatar";

const VISIBLE_COLLABORATORS = 3;

export type CollaboratorPerson = {
  key: string;
  name: string;
  avatarUrl?: string;
};

export function Collaborators({
  people,
  ownerKey,
}: {
  people: readonly CollaboratorPerson[];
  ownerKey?: string | null;
}) {
  const unique = [
    ...new Map(
      people
        .filter((person) => !ownerKey || person.key !== ownerKey)
        .map((person) => [person.key, person])
    ).values(),
  ];
  if (unique.length === 0) {
    return <GridEmptyValue />;
  }
  const visible = unique.slice(0, VISIBLE_COLLABORATORS);
  const overflow = unique.slice(VISIBLE_COLLABORATORS);
  return (
    <span
      aria-label={personNameList(unique)}
      className="flex items-center -space-x-0.5"
      role="img"
    >
      {visible.map((person) => (
        <PersonAvatar
          avatarUrl={person.avatarUrl}
          className={`${COLLABORATOR_AVATAR_SIZE_CLASS_NAME} cursor-default ring-2 ring-background`}
          decorative
          fallbackClassName={`${PERSON_AVATAR_PRIMARY_FALLBACK_CLASS_NAME} font-medium`}
          initials={getInitials(person.name)}
          key={person.key}
          name={person.name}
        />
      ))}

      <PersonOverflowChip
        accessibility={PersonOverflowChipAccessibility.Decorative}
        className="relative flex size-6 cursor-default items-center justify-center rounded-full bg-muted text-[10px] text-muted-foreground ring-2 ring-background"
        people={overflow}
      />
    </span>
  );
}

export function collaboratorsFromNames(
  names: readonly string[]
): CollaboratorPerson[] {
  return names.map((name) => ({ key: name, name }));
}

export const COLLABORATOR_AVATAR_SIZE_CLASS_NAME = "size-6";

export function collaboratorPeopleFromSource(
  collaborators: SourceCollaborators<string>
): CollaboratorPerson[] {
  return collaborators.people.map((person) => ({
    key: branchPersonKey(person),
    name: person.displayName ?? person.login ?? person.id,
    ...(person.avatarUrl ? { avatarUrl: person.avatarUrl } : {}),
  }));
}

export function closedLoopUserPersonKey(
  userId: string | null | undefined
): string | null {
  return userId
    ? branchPersonKey({ provider: BranchPersonProvider.ClosedLoop, id: userId })
    : null;
}
