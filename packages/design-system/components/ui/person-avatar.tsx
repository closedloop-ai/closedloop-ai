"use client";

import {
  Avatar,
  AvatarFallback,
  AvatarImage,
  AvatarStatus,
  avatarInitial,
} from "./avatar";
import { Tooltip, TooltipContent, TooltipTrigger } from "./tooltip";
import type { ComponentProps, ReactNode } from "react";

type PersonAvatarBaseProps = Omit<
  ComponentProps<typeof Avatar>,
  "aria-hidden" | "aria-label" | "children" | "name" | "role"
> & {
  name: string;
  avatarUrl?: string | null;
  initials?: string;
  fallback?: ReactNode;
  className?: string;
  online?: boolean;
  imageClassName?: string;
  fallbackClassName?: string;
  imageAlt?: string;
  nameTooltip?: boolean;
};

export type PersonAvatarProps = PersonAvatarBaseProps &
  (
    | { ariaLabel: string; decorative?: false; role?: "img" }
    | { ariaLabel?: never; decorative: true; role?: never }
    | { ariaLabel?: never; decorative?: false; role?: never }
  );

export function PersonAvatar({
  name,
  avatarUrl,
  initials,
  fallback,
  className,
  imageClassName,
  fallbackClassName,
  imageAlt = "",
  online = false,
  nameTooltip = true,
  ariaLabel,
  role,
  decorative,
  ...avatarProps
}: Readonly<PersonAvatarProps>) {
  const avatar = (
    <Avatar
      className={className}
      data-slot="avatar"
      {...avatarProps}
      {...avatarAccessibilityProps(decorative, ariaLabel, role)}
    >
      <AvatarImage
        alt={imageAlt}
        className={imageClassName}
        src={avatarUrl ?? undefined}
      />
      <AvatarFallback className={fallbackClassName}>
        {fallback ?? avatarInitial(initials ?? name)}
      </AvatarFallback>
      {online ? <AvatarStatus /> : null}
    </Avatar>
  );

  if (!nameTooltip || name.trim() === "") {
    return avatar;
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>{avatar}</TooltipTrigger>
      <TooltipContent>{name}</TooltipContent>
    </Tooltip>
  );
}

function avatarAccessibilityProps(
  decorative: boolean | undefined,
  ariaLabel: string | undefined,
  role: "img" | undefined
) {
  if (decorative) {
    return { "aria-hidden": true as const };
  }
  if (ariaLabel) {
    return { "aria-label": ariaLabel, ...(role ? { role } : {}) };
  }
  return {};
}


export const PERSON_AVATAR_PRIMARY_FALLBACK_CLASS_NAME = "text-[10px]";

export function personNameList(
  people: readonly Readonly<{ name: string }>[]
): string {
  return people.map((person) => person.name).join(", ");
}

export const PersonOverflowChipAccessibility = {
  Named: "named",
  Decorative: "decorative",
  Unlabelled: "unlabelled",
} as const;
export type PersonOverflowChipAccessibility =
  (typeof PersonOverflowChipAccessibility)[keyof typeof PersonOverflowChipAccessibility];

export function PersonOverflowChip({
  accessibility,
  className,
  people,
}: Readonly<{
  accessibility: PersonOverflowChipAccessibility;
  className?: string;
  people: readonly Readonly<{ name: string }>[];
}>) {
  if (people.length === 0) {
    return null;
  }
  const names = personNameList(people);
  return (
    <Tooltip delayDuration={PERSON_OVERFLOW_TOOLTIP_DELAY_MS}>
      <TooltipTrigger asChild>
        <span
          className={className}
          {...overflowChipAccessibilityProps(accessibility, names)}
        >
          +{people.length}
        </span>
      </TooltipTrigger>
      <TooltipContent align="center" side="bottom">
        {names}
      </TooltipContent>
    </Tooltip>
  );
}

const PERSON_OVERFLOW_TOOLTIP_DELAY_MS = 150;

function overflowChipAccessibilityProps(
  accessibility: PersonOverflowChipAccessibility,
  names: string
) {
  switch (accessibility) {
    case PersonOverflowChipAccessibility.Named:
      return { "aria-label": names, role: "img" as const };
    case PersonOverflowChipAccessibility.Decorative:
      return { "aria-hidden": true as const };
    case PersonOverflowChipAccessibility.Unlabelled:
      return {};
    default: {
      const unhandled: never = accessibility;
      return unhandled;
    }
  }
}
